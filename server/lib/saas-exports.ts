import { createHash, createHmac } from "node:crypto";
import { makeJob, type SourceSpec, send } from "./saas-engine";

export type ExportFormat = "json-array" | "json-object" | "ndjson" | "per-row" | "template";

export type ExportTarget = {
	url: string;
	method?: "POST" | "PUT" | "PATCH";
	headers?: Record<string, string>;
	format?: ExportFormat;
	wrapKey?: string;
	template?: string;
	batchSize?: number;
	columns?: string[];
	authType?: string;
	token?: string;
	username?: string;
	password?: string;
	clientId?: string;
	clientSecret?: string;
	tokenUrl?: string;
	scope?: string;
	refreshToken?: string;
	apiKeyName?: string;
	apiKeyIn?: string;
	signingSecret?: string;
	signatureHeader?: string;
	maxRetries?: number;
	backoffMs?: number;
	timeoutMs?: number;
	maxWaitMs?: number;
	requestsPerSecond?: number;
};

export type ExportResult = {
	ok: boolean;
	rows: number;
	requests: number;
	sentRows: number;
	error?: string;
};

type ExportRow = Record<string, unknown>;

export const SECRET_TARGET_FIELDS = [
	"token",
	"password",
	"clientSecret",
	"refreshToken",
	"signingSecret",
] as const;

const spec = (): SourceSpec => ({
	id: "export",
	name: "export",
	description: "outbound export target",
	category: "export",
	baseUrl: "{baseUrl}",
	fields: [],
	auth: {
		default: "none",
		modes: [
			"none",
			"bearer",
			"api-key",
			"basic",
			"oauth2-client-credentials",
			"oauth2-refresh",
		],
		basicUser: "{username}",
	},
	streams: ["export"],
	stream: () => ({ path: "" }),
});

const replacer = (_: string, value: unknown) =>
	typeof value === "bigint" ? Number(value) : value;

const escapeJson = (value: unknown) =>
	JSON.stringify(String(value ?? "")).slice(1, -1);

export const renderTemplate = (template: string, row: ExportRow) => {
	const text = template.replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (_, key: string) =>
		escapeJson(row[key]),
	);
	try {
		return JSON.parse(text) as unknown;
	} catch {
		throw new Error("template did not render valid json");
	}
};

const project = (row: ExportRow, columns?: string[]) =>
	columns?.length
		? Object.fromEntries(columns.map((c) => [c, row[c] ?? null]))
		: row;

export const exportRows = async (
	target: ExportTarget,
	input: ExportRow[],
	options: { onProgress?: (sent: number) => void } = {},
): Promise<ExportResult> => {
	const format = target.format ?? "json-array";
	const method = target.method ?? "POST";
	const size = Math.min(Math.max(1, target.batchSize ?? 500), 10_000);
	if (!target.url) throw new Error("target.url is required");
	if (format === "template" && !target.template)
		throw new Error("target.template is required for the template format");
	const config: Record<string, unknown> = {
		baseUrl: target.url,
		authType: target.authType ?? "none",
		token: target.token,
		username: target.username,
		password: target.password,
		clientId: target.clientId,
		clientSecret: target.clientSecret,
		tokenUrl: target.tokenUrl,
		scope: target.scope,
		refreshToken: target.refreshToken,
		apiKeyName: target.apiKeyName,
		apiKeyIn: target.apiKeyIn,
		maxRetries: target.maxRetries,
		backoffMs: target.backoffMs,
		timeoutMs: target.timeoutMs,
		maxWaitMs: target.maxWaitMs,
		requestsPerSecond: target.requestsPerSecond,
	};
	for (const key of Object.keys(config))
		if (config[key] === undefined) delete config[key];
	const job = makeJob(spec(), config, target.headers);
	const rows = input.map((r) => project(r, target.columns));
	const bodies: Array<{ body: string; type: string; count: number }> = [];

	if (format === "per-row" || format === "template") {
		for (const row of rows) {
			const payload = format === "template" ? renderTemplate(target.template ?? "", row) : row;
			bodies.push({ body: JSON.stringify(payload, replacer), type: "application/json", count: 1 });
		}
	} else {
		for (let i = 0; i < rows.length; i += size) {
			const slice = rows.slice(i, i + size);
			if (format === "ndjson")
				bodies.push({
					body: `${slice.map((r) => JSON.stringify(r, replacer)).join("\n")}\n`,
					type: "application/x-ndjson",
					count: slice.length,
				});
			else
				bodies.push({
					body: JSON.stringify(
						format === "json-object"
							? { [target.wrapKey || "rows"]: slice, count: slice.length }
							: slice,
						replacer,
					),
					type: "application/json",
					count: slice.length,
				});
		}
	}
	let sentRows = 0;
	let requests = 0;
	for (const item of bodies) {
		const headers: Record<string, string> = {
			"content-type": item.type,
			"idempotency-key": createHash("sha256").update(item.body).digest("hex"),
		};
		if (target.signingSecret)
			headers[(target.signatureHeader || "x-fossantir-signature").toLowerCase()] =
				`sha256=${createHmac("sha256", target.signingSecret).update(item.body).digest("hex")}`;
		try {
			const res = await send(job, method, new URL(target.url), item.body, headers);
			await res.arrayBuffer().catch(() => undefined);
		} catch (e) {
			return {
				ok: false,
				rows: rows.length,
				requests,
				sentRows,
				error: (e as Error).message,
			};
		}
		requests++;
		sentRows += item.count;
		options.onProgress?.(sentRows);
	}
	return { ok: true, rows: rows.length, requests, sentRows };
};
