import { invalidArgument, resourceNotFound } from "../lib/conjure";
import { json, type Service } from "../router";
import { externalRegistryVersions, externalSource, registryModel, registryVersion } from "./models-registry";

const prefix = "/models/api/external";

export default {
	name: "external-model-source",
	prefix,
	async handle({ path, method, body }) {
		const relative = path.slice(prefix.length);
		if (relative === "/search" && method === "POST") {
			const { query = "", modelType, baseUrl, egressPolicyId } = (await body()) ?? {};
			if ([query, modelType, baseUrl, egressPolicyId].some((value) => value !== undefined && typeof value !== "string")) return invalidArgument();
			const term = query.trim().toLowerCase();
			return json({ models: externalRegistryVersions()
				.filter(({ model, source }) => !term || [model.name, source.externalModelId].some((text) => text?.toLowerCase().includes(term)))
				.filter(({ source }) => (!modelType || source.modelType === modelType) && (!baseUrl || source.baseUrl === baseUrl) && (!egressPolicyId || source.credentialEgressConfig?.egressPolicy === egressPolicyId))
				.map(({ model, version, source }) => ({ modelRid: model.rid, modelVersionRid: version.rid, name: model.name, modelType: source.modelType, externalModelId: source.externalModelId })) });
		}
		const match = /^\/health\/([^/]+)\/([^/]+)$/.exec(relative);
		if (!match || method !== "GET") return undefined;
		const modelRid = decodeURIComponent(match[1]);
		const modelVersionRid = decodeURIComponent(match[2]);
		const version = registryVersion(modelVersionRid);
		const model = registryModel(modelRid);
		if (!model || !version || version.modelRid !== modelRid) return resourceNotFound("Default:NotFound", { modelRid, modelVersionRid });
		const source = externalSource(version.source ?? model.source);
		return json({ status: source?.externalModelId && source.modelType ? "UNKNOWN" : "UNCONFIGURED" });
	},
} satisfies Service;
