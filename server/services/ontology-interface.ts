import { kvGet, kvSet } from "../db";
import { can } from "../lib/authz";
import { currentUser } from "../lib/current-user";
import { customTypeGroups, versionRid } from "../lib/ontology-changes";
import { json, type Service } from "../router";
import { allLinkTypes, allObjectTypes } from "./ontology-metadata";

const prefix = "/ai-fde/api/ontology";
const ontologyRid = "ri.ontology.main.ontology.fossantir";
const canEditResources = () => can(currentUser().id, ontologyRid, "ontology:edit");
const forbidden = () => json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied", errorInstanceId: crypto.randomUUID(), parameters: {} }, 403);
type Entry = Record<string, unknown>;
const record = (value: unknown): Entry => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Entry : {};
const list = (value: unknown): string[] => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
const resources = async () => (await kvGet<Record<string, Entry>>("ontology-interface", "resources")) ?? {};
const nameOf = (value: Entry) => String(value.id ?? value.rid ?? value.typeId ?? "");
const matches = (value: Entry, key: string) => [value.id, value.rid, value.apiName, value.typeId].includes(key);
const byKeys = <T extends Entry>(values: T[], keys: string[]) => keys.length ? values.filter((value) => keys.some((key) => matches(value, key))) : values;
const types = () => {
	const objects = allObjectTypes();
	const links = allLinkTypes() as Entry[];
	const properties = objects.flatMap((object) => Object.values(object.propertyTypes) as Entry[]);
	return { objects, links, properties };
};
const select = (body: Entry, key: string) => list(body[key]);
const group = (items: Entry[]) => Object.fromEntries(items.map((item) => [nameOf(item), item]));
const propertyGroup = (items: Entry[]) => Object.fromEntries(items.map((item) => [String(item.rid ?? nameOf(item)), item]));
const error = (id: string) => json({ errorCode: "NOT_FOUND", errorName: "Default:NotFound", parameters: { id } }, 404);

export default {
	name: "ontology-interface",
	prefix,
	handle: async ({ path, method, url, body }) => {
		const rest = path.slice(prefix.length);
		const settings = ["/configuration", "/modifiable", "/asset-install-enabled"].includes(rest) ? (await kvGet<Entry>("ontology-interface", "settings")) ?? {} : {};
		if (!rest || rest === "/") {
			if (method !== "GET") return undefined;
			const { objects, links, properties } = types();
			return json({ ontologyRid, currentOntologyVersion: versionRid(), objectTypeCount: objects.length, linkTypeCount: links.length, propertyTypeCount: properties.length });
		}
		const resourceMatch = /^\/resource\/([^/]+)(?:\/(deleted-status))?$/.exec(rest);
		if (resourceMatch && rest !== "/resource/for-user" && method === "PUT") {
			if (!(await canEditResources())) return forbidden();
			const id = decodeURIComponent(resourceMatch[1]);
			const stored = await resources();
			if (!stored[id]) return error(id);
			const value = resourceMatch[2] ? { ...stored[id], deleted: url.searchParams.get("deleted") === "true" } : { ...stored[id], ...record(await body()), id };
			stored[id] = value;
			await kvSet("ontology-interface", "resources", stored);
			return json(value);
		}
		if (rest === "/resource" && method === "PUT") {
			if (!(await canEditResources())) return forbidden();
			const input = record(await body());
			const stored = await resources();
			const id = String(input.id ?? input.rid ?? crypto.randomUUID());
			if (stored[id]) return json({ errorCode: "CONFLICT", errorName: "Default:Conflict", parameters: { id } }, 409);
			const value = { ...input, id, createdBy: currentUser().id, deleted: false };
			stored[id] = value;
			await kvSet("ontology-interface", "resources", stored);
			return json(value);
		}
		if (rest === "/resource/type" && method === "GET") {
			const requestedType = url.searchParams.get("type");
			const stored = await resources();
			return json(Object.values(stored).filter((item) => !item.deleted && (!requestedType || item.type === requestedType)).map((item) => {
				if (url.searchParams.get("loadBytes") !== "false") return item;
				const { bytes: _bytes, ...metadata } = item;
				return metadata;
			}));
		}
		if (rest === "/resource/hash-bundle" && method === "GET") {
			const stored = await resources();
			const hashes = await Promise.all(Object.values(stored).filter((item) => !item.deleted).map(async (item) => [nameOf(item), Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(item)))).toString("hex")]));
			return json(Object.fromEntries(hashes));
		}
		if (rest === "/resource/for-user" && method === "PUT") {
			const input = record(await body());
			const stored = await resources();
			const ids = list(input.resourceIds ?? input.ids);
			return json({ resources: Object.values(stored).filter((item) => !item.deleted && (!ids.length || ids.includes(nameOf(item))) && (!input.type || item.type === input.type)) });
		}
		const usage = /^\/(link-type|object-type|property-type)\/([^/]+)\/(usage-status|uri-usage-status)$/.exec(rest);
		if (usage && method === "GET") {
			const { objects, links, properties } = types();
			const target = decodeURIComponent(usage[2]);
			const candidates = usage[1] === "link-type" ? links : usage[1] === "object-type" ? objects : properties;
			const found = candidates.some((item) => matches(item, target));
			const isLinked = links.some((item) => JSON.stringify(item.definition ?? {}).includes(target));
			return json({ used: found && (usage[1] !== "object-type" || isLinked || objects.some((item) => matches(item, target) && Boolean(item.datasetRid))) });
		}
		if (rest === "/types" || rest === "/specific-types" || rest === "/relevant-types" || rest === "/relevant-types/all" || rest === "/relevant-link-types" || rest === "/type-groups") {
			if (method !== "PUT") return undefined;
			const input = record(await body());
			if (rest === "/type-groups") {
				const groups = customTypeGroups() as Entry[];
				const converted = byKeys(groups, select(input, "typeGroupIds")).map((item) => ({ ...item, typeGroupId: item.rid ?? item.id, displayName: record(item.displayMetadata).displayName, childTypeGroupIds: list(item.childTypeGroupIds), typeIds: allObjectTypes().filter((object) => object.typeGroups.includes(String(item.rid))).map((object) => object.id) }));
				const grouping = { rootTypeGroupId: groups[0]?.rid ?? null, typeGroups: group(converted) };
				return json({ ...(input.objectTypeGroups !== false ? { objectTypeGroups: grouping } : {}), ...(input.propertyTypeGroups ? { propertyTypeGroups: grouping } : {}) });
			}
			const { objects, links, properties } = types();
			const selectValues = <T extends Entry>(values: T[], key: string) => Array.isArray(input[key]) && !select(input, key).length ? [] : byKeys(values, select(input, key));
			const selectedObjects = selectValues(objects, "objectTypes");
			const selectedProperties = selectValues(properties, "propertyTypes");
			const selectedLinks = selectValues(links, "linkTypes");
			if (rest === "/relevant-link-types") {
				const objectRids = selectValues(objects, "objectTypes").map((item) => item.rid);
				return json({ linkTypes: group(Array.isArray(input.objectTypes) ? selectedLinks.filter((item) => objectRids.some((rid) => JSON.stringify(item.definition).includes(rid))) : selectedLinks) });
			}
			if (rest.startsWith("/relevant-types")) {
				const forObjects = Array.isArray(input.objectTypes) ? selectedObjects.flatMap((item) => Object.values(item.propertyTypes) as Entry[]) : selectedProperties;
				return json({ propertyTypes: propertyGroup(forObjects) });
			}
			return json({ objectTypes: group(selectedObjects.map((item) => ({ ...item, typeId: item.id, displayName: item.displayMetadata.displayName }))), propertyTypes: propertyGroup(selectedProperties), linkTypes: group(selectedLinks), mediaTypes: {} });
		}
		if (method !== "GET") return undefined;
		const { objects, links, properties } = types();
		if (rest === "/version") {
			const changes = await kvGet<{ version: number }>("fossantir", "ontology-changes");
			return json({ version: versionRid(changes?.version) });
		}
		if (rest === "/status") return json({ status: objects.length ? "READY" : "EMPTY", currentOntologyVersion: versionRid(), objectTypeCount: objects.length });
		if (rest === "/configuration") return json({ ontologyRid, objectTypeIds: objects.map((item) => item.id), linkTypeIds: links.map((item) => item.id), settings });
		if (rest === "/property-approxes") return json({ propertyApproxes: propertyGroup(properties) });
		if (rest === "/modifiable") return json({ modifiable: settings.modifiable !== false && currentUser().isAdmin });
		if (rest === "/custom-code-invalid") return json({ invalid: objects.some((item) => Object.values(item.propertyTypes).some((property) => !record(property).type)) });
		if (rest === "/asset-install-enabled") return json({ enabled: settings.assetInstallEnabled !== false && Boolean(objects.length) });
		if (rest === "/package-assets-status") {
			const stored = await resources();
			return json({ installed: Object.keys(stored).filter((key) => !stored[key].deleted).length, ontologyVersion: versionRid() });
		}
		if (rest === "/horizon-cache") return json({ ontologyVersion: versionRid(), objectTypes: group(objects), linkTypes: group(links) });
		if (rest === "/jars") return json({ jars: Object.values(await resources()).filter((item) => item.type === "jar" && !item.deleted) });
		if (rest === "/download") return new Response(JSON.stringify({ ontologyVersion: versionRid(), objectTypes: objects, linkTypes: links, resources: await resources() }), { headers: { "content-type": "application/octet-stream" } });
		return undefined;
	},
} satisfies Service;
