import { kvSet } from "../db";
import { json, type Service } from "../router";

const supported = new Set(["Spark", "DataFusion", "Flink"]);
const service: Service = {
	name: "backends",
	prefix: "/ai-fde/api/backends",
	handle: async ({ path, method, body }) => {
		const match = path.match(/^\/ai-fde\/api\/backends\/([^/]+)\/convert$/);
		if (!match || method !== "PUT") return undefined;
		const pipelineRid = match[1];
		const input = (await body()) ?? {};
		if (!input.snapshot || !supported.has(input.fromBackend) || !supported.has(input.toBackend))
			return json({ errorName: "Backends:UnsupportedConversion" }, 400);
		if (input.fromBackend === input.toBackend)
			return json({ errorName: "Backends:SameBackend" }, 400);
		const snapshot = structuredClone(input.snapshot);
		snapshot.backendSettings = {
			...(snapshot.backendSettings ?? {}),
			backend: input.toBackend,
		};
		if (input.toBackend === "Flink") snapshot.streaming = true;
		else if ("streaming" in snapshot) delete snapshot.streaming;
		await kvSet("pipeline-backend-conversions", pipelineRid, {
			fromBackend: input.fromBackend,
			toBackend: input.toBackend,
			snapshot,
			convertedAt: new Date().toISOString(),
		});
		return json({ snapshot });
	},
};

export const eddieBackends: Service = {
	name: "eddie-backends",
	prefix: "/eddie/api/backends",
	handle: (ctx) => service.handle({ ...ctx, path: ctx.path.replace("/eddie/api", "/ai-fde/api") }),
};

export default service;
