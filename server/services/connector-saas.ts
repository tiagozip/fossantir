import { publicOrigin } from "../lib/auth";
import { getKind, registerKind } from "../lib/connectors";
import { deleteCredential, putCredential } from "../lib/credentials";
import { currentUser } from "../lib/current-user";
import { persistentMap } from "../lib/persistent-state";
import { checkRateLimit, consumeRateLimit, rateLimitResponse } from "../lib/rate-limit";
import { fillTemplate, kindOf, previewSource, resolveBase, testSource, type WebhookProvider } from "../lib/saas-engine";
import { type ExportResult, type ExportTarget, exportRows, SECRET_TARGET_FIELDS } from "../lib/saas-exports";
import { finishAuthCode, OAuthError, startAuthCode } from "../lib/saas-oauth";
import { registerSources, sourceById, sourceView, sources } from "../lib/saas-registry";
import {
	createListener,
	deleteListener,
	getListener,
	HOOK_PREFIX,
	listEvents,
	listListeners,
	MAX_BODY_BYTES,
	receiveDelivery,
	webhookEventsKind,
} from "../lib/saas-webhooks";
import { execute } from "../query/executor";
import { isSecretRef, resolveSecret } from "../query/connections";
import { limit, scan } from "../query/plan";
import { json, type Service } from "../router";

registerSources();
if (!getKind(webhookEventsKind.id)) registerKind(webhookEventsKind);

const PREFIX = "/fossantir/api/connectors/saas";

const PROVIDERS: WebhookProvider[] = [
	"github",
	"gitlab",
	"stripe",
	"shopify",
	"slack",
	"hubspot",
	"zendesk",
	"jira",
	"hmac-sha256",
	"token",
];

type RunRecord = {
	at: string;
	ok: boolean;
	rows: number;
	requests: number;
	sentRows: number;
	error?: string;
};

type ExportRecord = {
	id: string;
	name: string;
	datasetRid: string;
	target: ExportTarget;
	createdAt: string;
	runs: RunRecord[];
};

const { map: exportsMap, save: saveExports } = await persistentMap<string, ExportRecord>(
	"saas-exports",
	"definitions",
);

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

const resolvedConfig = (kind: ReturnType<typeof kindOf>, config: Record<string, unknown>) => {
	const out = { ...config };
	for (const field of kind.configFields) {
		if (!field.secret) continue;
		const value = out[field.key];
		if (value === undefined || value === null || value === "") continue;
		if (!isSecretRef(value)) throw new Error(`${field.key} must be a secret reference`);
		out[field.key] = resolveSecret(value);
	}
	return out;
};

const randomId = (prefix: string) => `${prefix}-${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;

const adminOnly = () =>
	currentUser().isAdmin ? undefined : json({ error: "only admins can call this api" }, { status: 403 });

const listenerView = (req: Request, l: Awaited<ReturnType<typeof getListener>>) =>
	l && { ...l, url: `${publicOrigin(req)}${HOOK_PREFIX}/${l.id}` };

const exportView = (record: ExportRecord) => ({
	...record,
	lastRun: record.runs.at(-1) ?? null,
});

const datasetRows = async (datasetRid: string, max: number) => {
	const result = await execute(limit(scan(datasetRid), max));
	return result.rows.map((row) =>
		Object.fromEntries(result.columns.map((c, i) => [c.name, row[i]])),
	);
};

const runExport = async (record: ExportRecord): Promise<ExportResult> => {
	const target: ExportTarget = { ...record.target };
	for (const key of SECRET_TARGET_FIELDS) {
		const value = target[key];
		if (typeof value === "string" && value) target[key] = resolveSecret(value);
	}
	const rows = await datasetRows(record.datasetRid, 1_000_000);
	const result = await exportRows(target, rows);
	record.runs = [
		...record.runs,
		{
			at: new Date().toISOString(),
			ok: result.ok,
			rows: result.rows,
			requests: result.requests,
			sentRows: result.sentRows,
			error: result.error,
		},
	].slice(-20);
	await saveExports();
	return result;
};

const checkTarget = (target: ExportTarget) => {
	if (!target || typeof target !== "object") throw new Error("target is required");
	if (!text(target.url)) throw new Error("target.url is required");
	try {
		const parsed = new URL(target.url);
		if (parsed.protocol !== "https:" && parsed.protocol !== "http:") throw new Error();
	} catch {
		throw new Error("target.url must be an http or https url");
	}
	for (const key of SECRET_TARGET_FIELDS) {
		const value = target[key];
		if (value === undefined || value === null || value === "") continue;
		if (!isSecretRef(value)) throw new Error(`target.${key} must be a secret reference`);
	}
	if (target.method && !["POST", "PUT", "PATCH"].includes(target.method))
		throw new Error("target.method must be POST, PUT or PATCH");
	if (target.format && !["json-array", "json-object", "ndjson", "per-row", "template"].includes(target.format))
		throw new Error("target.format is not supported");
	if (target.format === "template" && !target.template)
		throw new Error("target.template is required for the template format");
};

export const connectorSaas: Service = {
	name: "connector-saas",
	prefix: PREFIX,
	handle: async ({ req, path, method, url, body }) => {
		const denied = adminOnly();
		if (denied) return denied;
		const rest = path.slice(PREFIX.length);

		if (rest === "/sources" && method === "GET") return json(sources.map(sourceView));

		const sourceAction = rest.match(/^\/sources\/([^/]+)\/(test|preview)$/);
		if (sourceAction && method === "POST") {
			const spec = sourceById(sourceAction[1]);
			if (!spec) return json({ error: "unknown source" }, { status: 404 });
			const limited = checkRateLimit("external", req, "rate limit exceeded on connector test");
			if (limited) return limited;
			const input = (await body()) as { config?: Record<string, unknown> };
			if (!input?.config) return json({ error: "config is required" }, { status: 400 });
			try {
				const config = resolvedConfig(kindOf(spec), input.config);
				if (sourceAction[2] === "test") return json(await testSource(spec, config));
				return json(await previewSource(spec, config));
			} catch (e) {
				return json({ error: (e as Error).message }, { status: 400 });
			}
		}

		if (rest === "/oauth/start" && method === "POST") {
			const limited = checkRateLimit("auth", req);
			if (limited) return limited;
			const input = (await body()) as {
				source?: string;
				clientId?: string;
				clientSecret?: string;
				scope?: string;
				redirectUri?: string;
				authorizeUrl?: string;
				tokenUrl?: string;
				config?: Record<string, unknown>;
			};
			const spec = sourceById(text(input?.source));
			if (!spec) return json({ error: "unknown source" }, { status: 404 });
			try {
				const config = { ...(input.config ?? {}) };
				const baseUrl = (() => {
					try {
						return resolveBase(spec, config);
					} catch {
						return "";
					}
				})();
				const vars = { ...config, baseUrl };
				const authorizeUrl = text(input.authorizeUrl) || (spec.auth.authorizeUrl ? fillTemplate(spec.auth.authorizeUrl, vars) : "");
				const tokenUrl = text(input.tokenUrl) || (spec.auth.tokenUrl ? fillTemplate(spec.auth.tokenUrl, vars) : "");
				if (!authorizeUrl) return json({ error: `${spec.id} has no oauth authorize url, pass authorizeUrl` }, { status: 400 });
				const secretRef = text(input.clientSecret);
				if (secretRef && !isSecretRef(secretRef))
					return json({ error: "clientSecret must be a secret reference" }, { status: 400 });
				const started = startAuthCode({
					kind: spec.id,
					authorizeUrl,
					tokenUrl,
					clientId: text(input.clientId),
					clientSecret: secretRef ? resolveSecret(secretRef) : undefined,
					clientAuth: spec.auth.tokenAuth,
					redirectUri: text(input.redirectUri) || `${publicOrigin(req)}${PREFIX}/oauth/callback`,
					scope: text(input.scope) || spec.auth.authorizeScope || spec.auth.scope,
					authorizeParams: spec.auth.authorizeParams,
				});
				return json(started);
			} catch (e) {
				return json({ error: (e as Error).message }, { status: 400 });
			}
		}

		if (rest === "/oauth/callback" && method === "GET") {
			const providerError = url.searchParams.get("error");
			if (providerError)
				return json({ error: `provider refused authorization: ${providerError}` }, { status: 400 });
			const code = url.searchParams.get("code") ?? "";
			const state = url.searchParams.get("state") ?? "";
			if (!code || !state) return json({ error: "code and state are required" }, { status: 400 });
			try {
				const token = await finishAuthCode(state, code);
				const id = randomId(`oauth-${token.kind}`);
				const refreshRef = token.refreshToken ? `cred:connector/${id}-refresh` : null;
				if (token.refreshToken) await putCredential("connector", `${id}-refresh`, token.refreshToken);
				await putCredential("connector", `${id}-access`, token.accessToken);
				return json({
					source: token.kind,
					refreshTokenRef: refreshRef,
					accessTokenRef: `cred:connector/${id}-access`,
					expiresIn: token.expiresIn,
					authType: refreshRef ? "oauth2-refresh" : "bearer",
				});
			} catch (e) {
				const status = e instanceof OAuthError ? 400 : 502;
				return json({ error: (e as Error).message }, { status });
			}
		}

		if (rest === "/listeners" && method === "GET") {
			return json((await listListeners()).map((l) => listenerView(req, l)));
		}

		if (rest === "/listeners" && method === "POST") {
			const limited = checkRateLimit("pgWrite", req);
			if (limited) return limited;
			const input = (await body()) as {
				name?: string;
				provider?: string;
				secretRef?: string;
				signatureHeader?: string;
				maxEvents?: number;
			};
			if (!text(input?.name)) return json({ error: "name is required" }, { status: 400 });
			if (!PROVIDERS.includes(input.provider as WebhookProvider))
				return json({ error: `provider must be one of ${PROVIDERS.join(", ")}` }, { status: 400 });
			let secretRef = text(input.secretRef);
			let generated: string | undefined;
			if (secretRef && !isSecretRef(secretRef))
				return json({ error: "secretRef must be a secret reference" }, { status: 400 });
			if (!secretRef) {
				generated = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex");
				const credId = randomId("hook");
				await putCredential("connector-webhook", credId, generated);
				secretRef = `cred:connector-webhook/${credId}`;
			}
			const listener = await createListener({
				name: text(input.name),
				provider: input.provider as WebhookProvider,
				secretRef,
				signatureHeader: text(input.signatureHeader) || undefined,
				maxEvents: input.maxEvents,
			});
			return json({ ...listenerView(req, listener), secret: generated }, { status: 201 });
		}

		const listenerMatch = rest.match(/^\/listeners\/([^/]+)(\/events)?$/);
		if (listenerMatch) {
			const listener = await getListener(listenerMatch[1]);
			if (!listener) return json({ error: "listener not found" }, { status: 404 });
			if (listenerMatch[2] && method === "GET") {
				const max = Math.min(Math.max(1, Number(url.searchParams.get("limit")) || 100), 1000);
				return json(await listEvents(listener.id, max));
			}
			if (!listenerMatch[2] && method === "GET") return json(listenerView(req, listener));
			if (!listenerMatch[2] && method === "DELETE") {
				await deleteListener(listener.id);
				if (listener.secretRef.startsWith("cred:connector-webhook/"))
					await deleteCredential("connector-webhook", listener.secretRef.slice("cred:connector-webhook/".length));
				return json({ deleted: true });
			}
		}

		if (rest === "/exports" && method === "GET") return json([...exportsMap.values()].map(exportView));

		if (rest === "/exports" && method === "POST") {
			const limited = checkRateLimit("pgWrite", req);
			if (limited) return limited;
			const input = (await body()) as { name?: string; datasetRid?: string; target?: ExportTarget };
			if (!text(input?.name) || !text(input?.datasetRid))
				return json({ error: "name and datasetRid are required" }, { status: 400 });
			try {
				checkTarget(input.target as ExportTarget);
			} catch (e) {
				return json({ error: (e as Error).message }, { status: 400 });
			}
			const record: ExportRecord = {
				id: randomId("export"),
				name: text(input.name),
				datasetRid: text(input.datasetRid),
				target: input.target as ExportTarget,
				createdAt: new Date().toISOString(),
				runs: [],
			};
			exportsMap.set(record.id, record);
			await saveExports();
			return json(exportView(record), { status: 201 });
		}

		const exportMatch = rest.match(/^\/exports\/([^/]+)(\/run)?$/);
		if (exportMatch) {
			const record = exportsMap.get(exportMatch[1]);
			if (!record) return json({ error: "export not found" }, { status: 404 });
			if (!exportMatch[2] && method === "GET") return json(exportView(record));
			if (!exportMatch[2] && method === "DELETE") {
				exportsMap.delete(record.id);
				await saveExports();
				return json({ deleted: true });
			}
			if (exportMatch[2] && method === "POST") {
				const limited = checkRateLimit("external", req, "rate limit exceeded on connector export");
				if (limited) return limited;
				try {
					const result = await runExport(record);
					return json(result, { status: result.ok ? 200 : 502 });
				} catch (e) {
					return json({ error: (e as Error).message }, { status: 400 });
				}
			}
		}

		return undefined;
	},
};

const readLimited = async (req: Request, max: number) => {
	const reader = req.body?.getReader();
	if (!reader) return "";
	const chunks: Uint8Array[] = [];
	let size = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		size += value.byteLength;
		if (size > max) {
			await reader.cancel();
			return null;
		}
		chunks.push(value);
	}
	return Buffer.concat(chunks).toString("utf8");
};

const ipOf = (req: Request) =>
	req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";

export const saasHooks: Service = {
	name: "saas-hooks",
	prefix: HOOK_PREFIX,
	handle: async ({ req, path, method, url }) => {
		const match = path.slice(HOOK_PREFIX.length).match(/^\/([A-Za-z0-9]+)$/);
		if (!match || method !== "POST") return undefined;
		const id = match[1];
		const decision = consumeRateLimit("external", `saas-hook:${id}:${ipOf(req)}`);
		if (!decision.allowed) return rateLimitResponse(decision, "webhook rate limit exceeded");
		const listener = await getListener(id);
		if (!listener) return json({ error: "unknown listener" }, { status: 404 });
		const declared = Number(req.headers.get("content-length"));
		if (Number.isFinite(declared) && declared > MAX_BODY_BYTES)
			return json({ error: "body too large" }, { status: 413 });
		let secret = "";
		try {
			secret = resolveSecret(listener.secretRef);
		} catch {
			return json({ error: "listener secret is unavailable" }, { status: 500 });
		}
		const raw = await readLimited(req, MAX_BODY_BYTES);
		if (raw === null) return json({ error: "body too large" }, { status: 413 });
		const result = await receiveDelivery(id, {
			headers: req.headers,
			raw,
			secret,
			method,
			uri: `${publicOrigin(req)}${url.pathname}${url.search}`,
		});
		return json(result.body, { status: result.status });
	},
};
