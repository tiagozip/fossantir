import { createHmac } from "node:crypto";
import { AccessDeniedError, authorize, governedRid, READ } from "./access";
import { getCredential } from "./credentials";
import { assertPublicHost } from "./egress";
import { currentUser } from "./current-user";
import { type Webhook, webhooks } from "./store";

export const WEBHOOK_SECRET_SCOPE = "webhook-secrets";

const SIGNATURE_HEADER = "x-fossantir-signature";
const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"];
const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;
const JSON_PATH = /^\$(?:\.[A-Za-z0-9_-]+|\[\d+\])*$/;
const PATH_SEGMENT = /\.([A-Za-z0-9_-]+)|\[(\d+)\]/g;
const TEMPLATE = /\{\{\s*(input|secret)\.([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;
const WHOLE_TEMPLATE = /^\{\{\s*(input|secret)\.([A-Za-z_][A-Za-z0-9_]*)\s*\}\}$/;
const DEFAULT_TIMEOUT_MS = 10000;
const DEFAULT_RETRIES = 2;
const DEFAULT_BACKOFF_MS = 250;
const HISTORY_LIMIT = 100;
const SNIPPET_LIMIT = 4096;

export type WebhookSpec = {
	method?: string;
	url?: string;
	headers?: Record<string, string>;
	body?: unknown;
	inputs?: string[];
	outputs?: Record<string, string>;
	timeoutMs?: number;
	retries?: number;
	backoffMs?: number;
	signing?: { secret: string; header?: string };
};

export type WebhookExecution = {
	id: string;
	webhookRid: string;
	status: "succeeded" | "failed";
	attempts: number;
	latencyMs: number;
	httpStatus?: number;
	request?: {
		method: string;
		url: string;
		headers: Record<string, string>;
		body?: string;
	};
	response?: string;
	outputs?: Record<string, unknown>;
	error?: string;
	createdAt: string;
	userId?: string;
	version?: number;
	inputs?: { name: string; value: unknown }[];
};

export class WebhookRuntimeError extends Error {
	constructor(
		readonly errorCode: string,
		readonly errorName: string,
		readonly status: number,
		message: string,
	) {
		super(message);
	}
}

type RenderContext = {
	inputs: Record<string, unknown>;
	secrets: Map<string, string>;
};

type PreparedRequest = {
	method: string;
	url: string;
	headers: Record<string, string>;
	body?: string;
	secrets: string[];
};

type Outcome = {
	attempts: number;
	latencyMs: number;
	httpStatus?: number;
	body?: string;
	error?: string;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const isStringRecord = (value: unknown): value is Record<string, string> =>
	isRecord(value) && Object.values(value).every((item) => typeof item === "string");

const isIdentifier = (value: unknown): value is string =>
	typeof value === "string" && IDENTIFIER.test(value);

const optional = (value: unknown, check: (item: unknown) => boolean) =>
	value === undefined || check(value);

const integer = (min: number, max: number) => (item: unknown) =>
	typeof item === "number" && Number.isInteger(item) && item >= min && item <= max;

export const checkWebhookSpec = (
	value: unknown,
): { spec: WebhookSpec } | { error: string } => {
	if (!isRecord(value)) return { error: "execution must be an object" };
	const {
		method,
		url,
		headers,
		body,
		inputs,
		outputs,
		timeoutMs,
		retries,
		backoffMs,
		signing,
	} = value;
	const checks: Array<[boolean, string]> = [
		[
			optional(method, (item) => typeof item === "string" && METHODS.includes(item)),
			"method must be GET, POST, PUT, PATCH or DELETE",
		],
		[optional(url, (item) => typeof item === "string"), "url must be a string"],
		[optional(headers, isStringRecord), "headers must map names to strings"],
		[
			optional(inputs, (item) => Array.isArray(item) && item.every(isIdentifier)),
			"inputs must be an array of identifier names",
		],
		[
			optional(
				outputs,
				(item) =>
					isStringRecord(item) &&
					Object.values(item).every((path) => JSON_PATH.test(path)),
			),
			"outputs must map names to $ json paths",
		],
		[optional(timeoutMs, integer(1, 60000)), "timeoutMs must be an integer from 1 to 60000"],
		[optional(retries, integer(0, 5)), "retries must be an integer from 0 to 5"],
		[optional(backoffMs, integer(0, 60000)), "backoffMs must be an integer from 0 to 60000"],
		[
			optional(
				signing,
				(item) =>
					isRecord(item) &&
					isIdentifier(item.secret) &&
					optional(item.header, (header) => typeof header === "string" && header.length > 0),
			),
			"signing must name a secret and an optional header",
		],
	];
	const failed = checks.find(([ok]) => !ok);
	if (failed) return { error: failed[1] };
	return {
		spec: {
			method,
			url,
			headers,
			body,
			inputs,
			outputs,
			timeoutMs,
			retries,
			backoffMs,
			signing,
		} as WebhookSpec,
	};
};

const specs = new Map<string, WebhookSpec>();
const executions = new Map<string, WebhookExecution[]>();

export const setWebhookSpec = (webhookRid: string, spec: WebhookSpec) => {
	specs.set(webhookRid, spec);
};

export const webhookInputNames = (webhookRid: string) => specs.get(webhookRid)?.inputs ?? [];

export const specUsesSecrets = (spec: WebhookSpec | undefined) =>
	spec !== undefined && referencedSecrets(spec).length > 0;

export const webhookUsesSecrets = (webhookRid: string) => specUsesSecrets(specs.get(webhookRid));

export const canUseWebhook = async (webhook: Webhook, operation: string = READ) => {
	const user = currentUser();
	if (user.isAdmin || webhook.createdBy === user.id) return true;
	const parent = webhook.parentFolderRid;
	if (!parent || !governedRid(parent)) return false;
	return (await authorize(parent, operation)).allowed;
};

export const assertWebhookUse = async (webhookRid: string, operation: string = READ) => {
	const webhook = webhooks.find((item) => item.rid === webhookRid);
	if (webhook ? await canUseWebhook(webhook, operation) : currentUser().isAdmin) return;
	throw new AccessDeniedError({ allowed: false, resource: webhookRid, operation, reason: "role" });
};

export const forgetWebhook = (webhookRid: string) => {
	specs.delete(webhookRid);
	executions.delete(webhookRid);
};

export const listWebhookExecutions = (webhookRid: string) =>
	[...(executions.get(webhookRid) ?? [])].reverse();

const recordExecution = (execution: WebhookExecution) => {
	const history = [...(executions.get(execution.webhookRid) ?? []), execution];
	executions.set(execution.webhookRid, history.slice(-HISTORY_LIMIT));
};

const lookupToken = (kind: string, name: string, context: RenderContext) => {
	const value = kind === "input" ? context.inputs[name] : context.secrets.get(name);
	if (value === undefined)
		throw new WebhookRuntimeError(
			"INVALID_ARGUMENT",
			"WebhooksService:InvalidExecutionInputs",
			400,
			`${kind} ${name} is not set`,
		);
	return value;
};

const renderString = (text: string, context: RenderContext): unknown => {
	const whole = text.match(WHOLE_TEMPLATE);
	if (whole) return lookupToken(whole[1], whole[2], context);
	return text.replace(TEMPLATE, (_token: string, kind: string, name: string) =>
		String(lookupToken(kind, name, context)),
	);
};

const render = (node: unknown, context: RenderContext): unknown => {
	if (typeof node === "string") return renderString(node, context);
	if (Array.isArray(node)) return node.map((item) => render(item, context));
	if (isRecord(node))
		return Object.fromEntries(
			Object.entries(node).map(([key, item]) => [key, render(item, context)]),
		);
	return node;
};

const referencedSecrets = (spec: WebhookSpec) => {
	const names = [...JSON.stringify(spec).matchAll(TEMPLATE)]
		.filter((match) => match[1] === "secret")
		.map((match) => match[2]);
	return [...new Set(spec.signing ? [...names, spec.signing.secret] : names)];
};

const resolveSecret = (name: string) => {
	const value = getCredential<unknown>(WEBHOOK_SECRET_SCOPE, name);
	if (typeof value !== "string")
		throw new WebhookRuntimeError(
			"FAILED_PRECONDITION",
			"WebhooksService:SecretNotFound",
			422,
			`secret ${name} is not set`,
		);
	return value;
};

const assertPublicDestination = async (url: string) => {
	const target = new URL(url);
	if (!["http:", "https:"].includes(target.protocol))
		throw new WebhookRuntimeError(
			"INVALID_ARGUMENT",
			"WebhooksService:InvalidWebhook",
			400,
			`unsupported protocol ${target.protocol}`,
		);
	if (process.env.FOSSANTIR_WEBHOOK_ALLOW_PRIVATE === "1") return;
	const host = target.hostname.replace(/^\[(.*)\]$/, "$1");
	const allowed = await assertPublicHost(host).then(
		() => true,
		() => false,
	);
	if (!allowed)
		throw new WebhookRuntimeError(
			"PERMISSION_DENIED",
			"WebhooksService:BlockedDestination",
			403,
			`${host} resolves to a private network address`,
		);
};

const prepareRequest = async (
	webhook: Webhook,
	spec: WebhookSpec,
	inputs: Record<string, unknown>,
): Promise<PreparedRequest> => {
	const secretNames = referencedSecrets(spec);
	const secrets = new Map(
		secretNames.map((name): [string, string] => [name, resolveSecret(name)]),
	);
	const context: RenderContext = { inputs, secrets };
	const method = spec.method ?? "POST";
	const url = String(render(spec.url ?? webhook.url, context));
	const payload =
		spec.body !== undefined
			? render(spec.body, context)
			: Object.keys(inputs).length > 0
				? inputs
				: undefined;
	const body = payload === undefined ? undefined : JSON.stringify(payload);
	const headers: Record<string, string> = body === undefined ? {} : { "content-type": "application/json" };
	for (const [name, value] of Object.entries(spec.headers ?? {}))
		headers[name] = String(render(value, context));
	if (spec.signing) {
		const key = resolveSecret(spec.signing.secret);
		headers[spec.signing.header ?? SIGNATURE_HEADER] =
			`sha256=${createHmac("sha256", key).update(body ?? "").digest("hex")}`;
	}
	await assertPublicDestination(url);
	return { method, url, headers, body, secrets: [...secrets.values()] };
};

const send = async (request: PreparedRequest, spec: WebhookSpec): Promise<Outcome> => {
	const maxAttempts = (spec.retries ?? DEFAULT_RETRIES) + 1;
	const backoffMs = spec.backoffMs ?? DEFAULT_BACKOFF_MS;
	const timeoutMs = spec.timeoutMs ?? DEFAULT_TIMEOUT_MS;
	for (let attempt = 1; ; attempt++) {
		const started = performance.now();
		try {
			const response = await fetch(request.url, {
				method: request.method,
				headers: request.headers,
				body: request.body,
				redirect: "manual",
				signal: AbortSignal.timeout(timeoutMs),
			});
			const body = await response.text();
			const latencyMs = Math.round(performance.now() - started);
			if (response.status < 500 || attempt === maxAttempts)
				return { attempts: attempt, latencyMs, httpStatus: response.status, body };
		} catch (error) {
			const latencyMs = Math.round(performance.now() - started);
			if (attempt === maxAttempts)
				return {
					attempts: attempt,
					latencyMs,
					error: error instanceof Error ? error.message : String(error),
				};
		}
		await Bun.sleep(backoffMs * 2 ** (attempt - 1));
	}
};

const readPath = (root: unknown, path: string) =>
	[...path.slice(1).matchAll(PATH_SEGMENT)].reduce<unknown>(
		(node, [, key, index]) =>
			(node as Record<string | number, unknown> | undefined)?.[key ?? Number(index)],
		root,
	);

const mapOutputs = (outputs: Record<string, string>, body = "") => {
	let parsed: unknown;
	try {
		parsed = JSON.parse(body);
	} catch {
		throw new Error("response body is not JSON, so outputs cannot be mapped");
	}
	return Object.fromEntries(
		Object.entries(outputs).map(([name, path]) => [name, readPath(parsed, path) ?? null]),
	);
};

const redact = (text: string, secrets: string[]) =>
	secrets
		.filter((secret) => secret.length > 0)
		.reduce((clean, secret) => clean.replaceAll(secret, "[redacted]"), text);

const snippet = (text: string, secrets: string[]) => {
	const clean = redact(text, secrets);
	return clean.length > SNIPPET_LIMIT
		? `${clean.slice(0, SNIPPET_LIMIT)}...[truncated]`
		: clean;
};

const checkInputs = (spec: WebhookSpec, inputs: Record<string, unknown>) => {
	const declared = spec.inputs ?? Object.keys(inputs);
	const missing = declared.filter((name) => inputs[name] === undefined);
	const undeclared = Object.keys(inputs).filter((name) => !declared.includes(name));
	if (missing.length > 0)
		throw new WebhookRuntimeError(
			"INVALID_ARGUMENT",
			"WebhooksService:InvalidExecutionInputs",
			400,
			`missing inputs: ${missing.join(", ")}`,
		);
	if (undeclared.length > 0)
		throw new WebhookRuntimeError(
			"INVALID_ARGUMENT",
			"WebhooksService:InvalidExecutionInputs",
			400,
			`undeclared inputs: ${undeclared.join(", ")}`,
		);
};

export const invokeWebhook = async (
	webhookRid: string,
	inputs: Record<string, unknown> = {},
	options: { id?: string; draft?: WebhookSpec } = {},
): Promise<WebhookExecution> => {
	const webhook = webhooks.find((item) => item.rid === webhookRid);
	if (!webhook)
		throw new WebhookRuntimeError(
			"NOT_FOUND",
			"WebhooksService:WebhookNotFound",
			404,
			`webhook ${webhookRid} does not exist`,
		);
	const spec = options.draft ?? specs.get(webhookRid) ?? {};
	checkInputs(spec, inputs);
	const execution: WebhookExecution = {
		id: options.id ?? crypto.randomUUID(),
		webhookRid,
		status: "failed",
		attempts: 0,
		latencyMs: 0,
		createdAt: new Date().toISOString(),
	};
	try {
		const prepared = await prepareRequest(webhook, spec, inputs);
		execution.request = {
			method: prepared.method,
			url: redact(prepared.url, prepared.secrets),
			headers: Object.fromEntries(
				Object.entries(prepared.headers).map(([name, value]) => [
					name,
					redact(value, prepared.secrets),
				]),
			),
			body: prepared.body === undefined ? undefined : snippet(prepared.body, prepared.secrets),
		};
		const outcome = await send(prepared, spec);
		execution.attempts = outcome.attempts;
		execution.latencyMs = outcome.latencyMs;
		execution.httpStatus = outcome.httpStatus;
		if (outcome.body !== undefined) execution.response = snippet(outcome.body, prepared.secrets);
		if (outcome.error) throw new Error(outcome.error);
		const status = outcome.httpStatus ?? 0;
		if (status < 200 || status >= 300) throw new Error(`endpoint responded with HTTP ${status}`);
		if (spec.outputs) execution.outputs = mapOutputs(spec.outputs, outcome.body);
		execution.status = "succeeded";
	} catch (error) {
		execution.error = error instanceof Error ? error.message : String(error);
	}
	if (!options.draft) recordExecution(execution);
	return execution;
};
