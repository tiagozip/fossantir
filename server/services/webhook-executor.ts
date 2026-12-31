import { kvGet, kvSet, pg } from "../db";
import { AccessDeniedError, assertAccess, governedRid, READ, WRITE } from "../lib/access";
import { currentUser } from "../lib/current-user";
import { webhooks } from "../lib/store";
import { assertWebhookUse, checkWebhookSpec, invokeWebhook, listWebhookExecutions, type WebhookExecution, WebhookRuntimeError } from "../lib/webhook-runtime";
import { json, type Service } from "../router";

const prefix = "/webhooks/api/executor";
type Trigger = Pick<WebhookExecution, "id" | "webhookRid" | "createdAt" | "userId" | "version" | "inputs">;
const pending = new Map<string, Trigger>();
const invalid = () => json({ errorName: "WebhooksService:InvalidExecutionInputs" }, 400);
const missing = () => json({ errorName: "WebhooksService:WebhookNotFound" }, 404);
const denied = () => json({ errorName: "WebhooksService:PermissionDenied" }, 403);

const typedValue = (value: unknown): Record<string, unknown> => {
	if (value === null || value === undefined) return { type: "null", null: {} };
	if (typeof value === "boolean") return { type: "boolean", boolean: value };
	if (typeof value === "number") {
		const type = !Number.isInteger(value) ? "double" : Math.abs(value) < 2 ** 31 ? "integer" : "long";
		return { type, [type]: value };
	}
	if (Array.isArray(value)) return { type: "list", list: { values: value.map(typedValue) } };
	if (typeof value === "object") return { type: "record", record: { value } };
	return { type: "string", string: String(value) };
};

const parsedOutputs = (outputs: Record<string, unknown>) =>
	Object.entries(outputs).map(([name, value]) => ({ name, value: typedValue(value) }));

const rawResponse = ({ response }: WebhookExecution) => {
	if (!response) return null;
	try {
		return JSON.parse(response) as unknown;
	} catch {
		return response;
	}
};

const triggerView = ({ id, webhookRid, createdAt, userId, version, inputs }: Trigger) => ({
	instanceId: id,
	webhookInstanceId: id,
	webhookRid,
	locator: { webhookRid, version: version ?? 1 },
	webhookExecutionArgs: { userId },
	inputs: inputs ?? [],
	createdAt,
	triggeredOn: createdAt,
});

const canSeeResponse = ({ userId, webhookRid }: WebhookExecution) => {
	const user = currentUser();
	if (user.isAdmin) return true;
	return (userId ?? webhooks.find((entry) => entry.rid === webhookRid)?.createdBy) === user.id;
};

const stateOf = (execution: WebhookExecution, visible: boolean) => {
	if (execution.status === "failed")
		return { type: "finishedWithFailure", finishedWithFailure: { error: { safeErrorMessage: execution.error } } };
	const raw = visible ? rawResponse(execution) : null;
	const result = visible && execution.outputs
		? { type: "parsed", parsed: { result: parsedOutputs(execution.outputs) } }
		: raw === null ? undefined : { type: "unparsed", unparsed: raw };
	return { type: "finishedWithSuccess", finishedWithSuccess: result ? { result } : {} };
};

const summarize = (execution: WebhookExecution) => {
	const visible = canSeeResponse(execution);
	return {
		...triggerView(execution),
		status: execution.status,
		httpStatus: execution.httpStatus,
		outputs: visible ? execution.outputs : undefined,
		state: stateOf(execution, visible),
	};
};

const resultOf = (execution: WebhookExecution, callId?: string) => {
	if (execution.status === "failed")
		return {
			type: "failure",
			failure: {
				type: "error",
				error: { safeErrorMessage: execution.error, externalSystemDataHasBeenPossiblyChangedByThisTask: execution.httpStatus !== undefined },
			},
		};
	const raw = rawResponse(execution);
	return {
		type: "success",
		success: {
			unparsed: { result: callId && raw !== null ? { [callId]: raw } : raw },
			parsingResult: execution.outputs
				? { type: "success", success: { result: parsedOutputs(execution.outputs) } }
				: undefined,
		},
	};
};

const assertWebhook = async (rid: string, operation: string) => {
	const webhook = webhooks.find((entry) => entry.rid === rid);
	const parent = webhook?.parentFolderRid;
	if (!parent || !governedRid(parent)) return assertWebhookUse(rid, operation);
	await assertAccess(parent, operation);
};

const webhookDenial = async (rid: string, operation: string) => {
	try {
		await assertWebhook(rid, operation);
	} catch (error) {
		if (!(error instanceof AccessDeniedError)) throw error;
		return denied();
	}
};

const saveExecution = async (execution: WebhookExecution) => {
	await kvSet("webhook-executions", execution.id, execution);
	return execution;
};

const statusOf = async (id: string) => {
	const stored = await kvGet<WebhookExecution>("webhook-executions", id);
	if (stored) {
		await assertWebhook(stored.webhookRid, READ);
		return summarize(stored);
	}
	const running = pending.get(id);
	if (running) {
		await assertWebhook(running.webhookRid, READ);
		return { ...triggerView(running), status: "running", state: { type: "running", running: {} } };
	}
	for (const webhook of webhooks) {
		const result = listWebhookExecutions(webhook.rid).find((execution) => execution.id === id);
		if (!result) continue;
		await assertWebhook(webhook.rid, READ);
		return summarize(result);
	}
};

export default {
	name: "webhook-executor",
	prefix,
	async handle({ path, method, body, url }) {
		const rest = path.slice(prefix.length);
		const status = rest.match(/^\/v0\/status\/([^/]+)$/);
		if (status && method === "GET") {
			try {
				const result = await statusOf(status[1]);
				return result ? json(result) : json({ errorName: "WebhooksService:ExecutionNotFound" }, 404);
			} catch (error) {
				if (!(error instanceof AccessDeniedError)) throw error;
				return denied();
			}
		}
		if (rest === "/v0/status/bulk" && method === "POST") {
			const ids: unknown = await body();
			if (!Array.isArray(ids) || ids.length > 100 || ids.some((id) => typeof id !== "string")) return invalid();
			const entries = await Promise.all(
				ids.map(async (id: string) => [id, await statusOf(id).catch((error) => {
					if (error instanceof AccessDeniedError) return undefined;
					throw error;
				})] as const),
			);
			return json(Object.fromEntries(entries.filter(([, result]) => result)));
		}
		const history = rest.match(/^\/v0\/([^/]+)\/executions$/);
		if (history && method === "POST") {
			const rid = decodeURIComponent(history[1]);
			if (!webhooks.some((entry) => entry.rid === rid)) return missing();
			const refusal = await webhookDenial(rid, READ);
			if (refusal) return refusal;
			const offset = Math.max(0, Number.parseInt(url.searchParams.get("pageToken") ?? "0", 10) || 0);
			const rows = await pg`select value from kv where namespace = 'webhook-executions' and value->>'webhookRid' = ${rid} order by updated_at desc, key desc limit 26 offset ${offset}`;
			const all = rows.map((row) => row.value as WebhookExecution);
			return json({ executions: all.slice(0, 25).map(summarize), nextPageToken: all.length > 25 ? String(offset + 25) : null });
		}
		if (method !== "POST" || !["/v0/asynchronous", "/v1/synchronous", "/v1/synchronous/unsaved"].includes(rest)) return undefined;
		const input = (await body()) ?? {};
		const rid = input.locator?.webhookRid ?? input.webhookRid;
		const webhook = webhooks.find((entry) => entry.rid === rid);
		if (!webhook) return missing();
		const refusal = await webhookDenial(rid, WRITE);
		if (refusal) return refusal;
		const supplied = input.inputs ?? {};
		if (typeof supplied !== "object" || supplied === null) return invalid();
		if (Array.isArray(supplied) && supplied.some((entry) => typeof entry?.name !== "string")) return invalid();
		const inputs = Array.isArray(supplied) ? Object.fromEntries(supplied.map(({ name, value }) => [name, value])) : supplied;
		const trigger = {
			userId: currentUser().id,
			version: Number(input.locator?.version) || 1,
			inputs: Object.entries(inputs).map(([name, value]) => ({ name, value })),
		};
		if (rest === "/v0/asynchronous") {
			const instanceId = crypto.randomUUID();
			pending.set(instanceId, { ...trigger, id: instanceId, webhookRid: rid, createdAt: new Date().toISOString() });
			void invokeWebhook(rid, inputs, { id: instanceId }).then((execution) => saveExecution({ ...execution, ...trigger })).catch(() => undefined).finally(() => pending.delete(instanceId));
			return json({ instanceId });
		}
		const draft = rest.endsWith("/unsaved") ? checkWebhookSpec(input.config) : undefined;
		if (draft && ("error" in draft || (draft.spec.url && draft.spec.url !== webhook.url) || draft.spec.signing || /\{\{\s*secret\./.test(JSON.stringify(draft.spec)))) return invalid();
		try {
			const execution = { ...(await invokeWebhook(rid, inputs, { draft: draft?.spec })), ...trigger };
			if (!draft) await saveExecution(execution);
			const [firstCall] = input.config?.magritteRestWebhook?.calls ?? input.config?.internalRestWebhook?.calls ?? [];
			return json({ ...summarize(execution), result: resultOf(execution, firstCall?.callId) });
		} catch (error) {
			if (!(error instanceof WebhookRuntimeError)) throw error;
			return json({ errorName: error.errorName, errorCode: error.errorCode }, error.status);
		}
	},
} satisfies Service;
