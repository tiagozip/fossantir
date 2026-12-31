import { kvGet, kvSet, pg } from "../db";
import { assertAccess, isAdminCaller } from "../lib/access";
import { conjureErrorResponse } from "../lib/conjure";
import { enrollmentRid } from "../lib/workspace-settings-store";
import { json, type Service } from "../router";
import { deploymentForModel } from "./foundry-ml-live";

type Configuration = Record<string, unknown>;
type Registered = { rid: string; configuration: Configuration };
const namespace = "registered-model";
const object = (value: unknown): value is Configuration => !!value && typeof value === "object" && !Array.isArray(value);
const service = {
	name: "RegisteredModelService",
	prefix: "/language-model-service/api/registered-model",
	async handle(ctx) {
		const [enrollment, action, tail, extra] = ctx.path.slice(service.prefix.length).split("/").filter(Boolean).map(decodeURIComponent);
		if (!enrollment || !action || extra) return undefined;
		if (enrollment !== enrollmentRid) return conjureErrorResponse("NOT_FOUND");
		if (!isAdminCaller()) return conjureErrorResponse("PERMISSION_DENIED");
		const configKey = `${enrollment}/config`;
		const modelNamespace = `${namespace}/${enrollment}`;
		const { method } = ctx;
		if (action === "enrollment-config" && !tail) {
			if (method === "GET") return json((await kvGet<Configuration>(namespace, configKey)) ?? {});
			if (method === "PUT") {
				const body = await ctx.body();
				if (!object(body)) return conjureErrorResponse("INVALID_ARGUMENT");
				await kvSet(namespace, configKey, body);
				return new Response(null, { status: 204 });
			}
		}
		if (method === "POST" && action === "foundry-ml-live" && tail === "base-model-configuration") {
			const body = await ctx.body();
			if (typeof body?.modelRid !== "string" || (body.branch != null && body.branch !== "master")) return conjureErrorResponse("INVALID_ARGUMENT");
			await assertAccess(body.modelRid);
			const deployment = deploymentForModel(body.modelRid);
			if (!deployment) return conjureErrorResponse("NOT_FOUND");
			return json({ modelConfiguration: { displayName: deployment.name, metadata: { inputSchema: deployment.inputSchema }, modelBackendConfiguration: { modelSource: { type: "foundryMlLive", foundryMlLive: { modelRid: deployment.modelRid, branch: "master" } }, liveDeploymentRid: deployment.liveDeploymentRid } } });
		}
		if (method === "POST" && action === "load" && !tail) {
			const body = (await ctx.body()) ?? {};
			const size = body.pageSize ?? 100;
			const cursor = body.pageToken ?? "";
			if (!Number.isInteger(size) || size < 1 || size > 1000 || typeof cursor !== "string") return conjureErrorResponse("INVALID_ARGUMENT");
			const rows = await pg`select key, value from kv where namespace = ${modelNamespace} and key > ${cursor} order by key limit ${size + 1}`;
			return json({ models: rows.slice(0, size).map((row) => row.value), nextPageToken: rows.length > size ? rows[size - 1].key : null });
		}
		if (method === "POST" && action === "register" && !tail) {
			const body = await ctx.body();
			if (!object(body?.modelConfiguration) || typeof body.modelConfiguration.displayName !== "string" || !body.modelConfiguration.displayName.trim()) return conjureErrorResponse("INVALID_ARGUMENT");
			const rid = `ri.language-model-service.main.registered-model.${crypto.randomUUID()}`;
			const registeredModel: Registered = { rid, configuration: body.modelConfiguration };
			await kvSet(modelNamespace, rid, registeredModel);
			return json({ registeredModel });
		}
		if (action !== "registered-models" || !tail) return undefined;
		if (method === "DELETE") {
			const rows = await pg`delete from kv where namespace = ${modelNamespace} and key = ${tail} returning key`;
			return rows.length ? new Response(null, { status: 204 }) : conjureErrorResponse("NOT_FOUND");
		}
		if (method === "POST") {
			const body = await ctx.body();
			if (!object(body?.modelConfiguration) || (body.modelConfiguration.displayName !== undefined && (typeof body.modelConfiguration.displayName !== "string" || !body.modelConfiguration.displayName.trim()))) return conjureErrorResponse("INVALID_ARGUMENT");
			const rows = await pg`update kv set value = jsonb_set(value, '{configuration}', (value->'configuration') || ${body.modelConfiguration}::jsonb), updated_at = now()
				where namespace = ${modelNamespace} and key = ${tail} returning value`;
			return rows.length ? json({ registeredModel: rows[0].value }) : conjureErrorResponse("NOT_FOUND");
		}
		return undefined;
	},
} satisfies Service;
export default service;
