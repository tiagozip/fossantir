import { kvGet } from "../db";
import { json, type Service } from "../router";

const prefix = "/ai-fde/api/schemamigrations/load";
type Changes = {
	version: number;
	diffs: Record<string, { affectedObjectTypes?: Record<string, string>; affectedInterfaceTypes?: Record<string, string> }>;
	objectTraits: Record<string, { interfaces: { interfaceTypeRid: string; properties: Record<string, string> }[] }>;
	interfaceTypes: Record<string, { allPropertiesV2?: Record<string, unknown>; propertiesV3?: Record<string, unknown> }>;
	schemaMigrations?: Record<string, Record<string, unknown[]>>;
};
const empty: Changes = { version: 1, diffs: {}, objectTraits: {}, interfaceTypes: {} };

export default {
	name: "ontology-schema-migrations",
	prefix,
	handle: async ({ method, path, body }) => {
		const rest = path.slice(prefix.length);
		if (method !== "PUT" || !["/objecttypes", "/interfacetype/statuses", "/interfacetype/implementingobjecttypecompliance"].includes(rest)) return undefined;
		const input = await body();
		const state = await kvGet<Changes>("fossantir", "ontology-changes") ?? empty;
		const transitions = (rid: string, kind: "affectedObjectTypes" | "affectedInterfaceTypes") => Object.entries(state.diffs ?? {}).flatMap(([version, diff]) => diff[kind]?.[rid] ? [{ rid: `ri.ontology.main.schema-transition.${version.replace("->", "-")}.${rid.split(".").at(-1)}`, fromVersion: `ri.ontology.main.ontology-version.fossantir-${version.split("->")[0]}`, toVersion: `ri.ontology.main.ontology-version.fossantir-${version.split("->")[1]}`, change: diff[kind]?.[rid], migrations: state.schemaMigrations?.[version]?.[rid] ?? [] }] : []);
		if (rest === "/objecttypes") {
			const refs = Array.isArray(input?.objectTypeRids) ? input.objectTypeRids : [];
			return json({ schemaTransitions: refs.map((ref: string | { objectTypeRid: string; ontologyVersion?: string }) => {
				const objectTypeRid = typeof ref === "string" ? ref : ref.objectTypeRid;
				const ontologyVersion = (typeof ref === "string" ? undefined : ref.ontologyVersion) ?? `ri.ontology.main.ontology-version.fossantir-${state.version}`;
				const target = Number(ontologyVersion.match(/fossantir-(\d+)$/)?.[1] ?? state.version);
				const schemaTransitions = transitions(objectTypeRid, "affectedObjectTypes").filter(({ toVersion }) => Number(toVersion.split("-").at(-1)) <= target);
				return { objectTypeRid, ontologyVersion, schemaTransitions };
			}) });
		}
		const interfaceRid = String(input?.interfaceTypeRid ?? "");
		const implementingObjectTypeCompliance = Object.fromEntries(Object.entries(state.objectTraits ?? {}).flatMap(([id, traits]) => {
			const implementation = traits.interfaces.find((item) => item.interfaceTypeRid === interfaceRid);
			if (!implementation) return [];
			const required = Object.keys(state.interfaceTypes?.[interfaceRid]?.propertiesV3 ?? {});
			const missingProperties = required.filter((rid) => !implementation.properties[rid]);
			return [[`ri.ontology.main.object-type.${id}`, { type: missingProperties.length ? "nonCompliant" : "compliant", ...(missingProperties.length ? { nonCompliant: { missingProperties } } : { compliant: {} }) }]];
		}));
		if (rest === "/interfacetype/statuses") {
			const nonCompliantObjectTypeRids = Object.keys(implementingObjectTypeCompliance).filter((rid) => implementingObjectTypeCompliance[rid].type === "nonCompliant");
			const complianceStatus = nonCompliantObjectTypeRids.length
				? { type: "nonCompliant", nonCompliant: { objectTypeRids: nonCompliantObjectTypeRids } }
				: { type: "compliant", compliant: {} };
			return json({ statuses: transitions(interfaceRid, "affectedInterfaceTypes").map((transition) => ({ ...transition, complianceStatus })) });
		}
		return json({ implementingObjectTypeCompliance });
	},
} satisfies Service;
