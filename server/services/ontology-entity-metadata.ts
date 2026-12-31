import { kvGet, kvSet, migrate } from "../db";
import { datasetSources, objectTypeDefs } from "../lib/store";
import { derivedFields } from "../lib/geo";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";

type Data = Record<string, unknown>;
const namespace = "ontology-system-entity-metadata";
const ontology = "ri.ontology.main.ontology.fossantir";
const data = (value: unknown): Data => value && typeof value === "object" && !Array.isArray(value) ? value as Data : {};
const changes = (value: unknown) => Object.entries(data(value));
const backend = (v2 = false) => ({
	targetStorageBackend: v2 ? { type: "objectStorageV2", objectStorageV2: {} } : { type: "objectStorageV1", objectStorageV1: {} },
	...(v2 ? { entityConfig: { objectDbTypeConfigs: { highbury: { objectDbConfigs: { "ri.highbury.main.cluster.1": { configValue: "{}" } } } } } } : {}),
});
const objectFallback = (rid: string) => {
	const item = objectTypeDefs.find((candidate) => candidate.rid === rid);
	return { arePatchesEnabled: !datasetSources.some((source) => source.datasetRid === item?.datasetRid), ...backend(Boolean(item && derivedFields(item.id).length)), editsResolutionStrategies: { strategies: {} } };
};
const linkFallback = () => ({ arePatchesEnabled: false, ...backend(), editsResolutionStrategies: { strategies: {} } });

const service = (prefix: string): Service => ({
	name: "ontology-entity-metadata",
	prefix: `${prefix}/entityMetadata`,
	handle: async ({ path, method, body, url }) => {
		const rest = path.slice(`${prefix}/entityMetadata`.length);
		if (rest === "/profile-configs/streaming" && method === "GET") return json({ streamingProfileConfigs: await kvGet<Data>(namespace, "streaming-profile-configs") ?? {} });
		if (rest === "/system/modify" && method === "POST") {
			if (!currentUser().isAdmin) return json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" }, 403);
			const requestedOntology = url.searchParams.get("ontologyRid");
			if (requestedOntology && requestedOntology !== ontology) return json({ errorCode: "NOT_FOUND", errorName: "Default:NotFound" }, 404);
			const request = data(await body());
			await migrate();
			const objects = changes(request.objectTypeSystemEntityMetadata ?? request.objectTypeEntityMetadata);
			const links = changes(request.linkTypeSystemEntityMetadata ?? request.linkTypeEntityMetadata);
			for (const [rid, value] of objects) await kvSet(namespace, `objectType:${rid}`, { ...await kvGet<Data>(namespace, `objectType:${rid}`), ...data(value) });
			for (const [rid, value] of links) await kvSet(namespace, `linkType:${rid}`, { ...await kvGet<Data>(namespace, `linkType:${rid}`), ...data(value) });
			if (request.streamingProfileConfigs) await kvSet(namespace, "streaming-profile-configs", data(request.streamingProfileConfigs));
			return json({ ontologyRid: ontology, modifiedObjectTypeRids: objects.map(([rid]) => rid), modifiedLinkTypeRids: links.map(([rid]) => rid) });
		}
		if (rest !== "/load" || method !== "POST") return undefined;
		const request = data(await body());
		const objectTypes = await Promise.all((Array.isArray(request.objectTypes) ? request.objectTypes : []).map(async (reference) => {
			const rid = String(data(reference).objectTypeRid ?? "");
			const stored = await kvGet<Data>(namespace, `objectType:${rid}`);
			const loaded = { ...objectFallback(rid), ...stored };
			return { objectTypeRid: rid, objectTypeEntityMetadata: loaded, ...(request.includeSystemEntityMetadata === true ? { objectTypeSystemEntityMetadata: stored ?? {} } : {}) };
		}));
		const linkTypes = await Promise.all((Array.isArray(request.linkTypes) ? request.linkTypes : []).map(async (reference) => {
			const rid = String(data(reference).linkTypeRid ?? "");
			const stored = await kvGet<Data>(namespace, `linkType:${rid}`);
			return { linkTypeRid: rid, linkTypeEntityMetadata: { ...linkFallback(), ...stored }, ...(request.includeSystemEntityMetadata === true ? { linkTypeSystemEntityMetadata: stored ?? {} } : {}) };
		}));
		return json({ objectTypes, linkTypes });
	},
});

export default service("/ontology-metadata/api");
export const aiEntityMetadata = service("/ai-fde/api");
