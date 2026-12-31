import { expect, test } from "bun:test";
import { kvGet, kvSet, pg } from "../db";
import service from "../services/ontology-schema-migrations";

const call = async (path: string, value: unknown) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const response = await service.handle({ method: "PUT", path: url.pathname, url, req: new Request(url, { method: "PUT" }), body: async () => value });
	if (!response) throw new Error(`unhandled ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};

test("migration loads use persisted ontology changes and interface mappings", async () => {
	const before = await kvGet<Record<string, unknown>>("fossantir", "ontology-changes");
	const interfaceRid = "ri.ontology.main.interface.test";
	const objectTypeRid = "ri.ontology.main.object-type.test";
	await kvSet("fossantir", "ontology-changes", {
		...before,
		version: 2,
		diffs: { "1->2": { affectedObjectTypes: { [objectTypeRid]: "UPDATED" }, affectedInterfaceTypes: { [interfaceRid]: "UPDATED" } } },
		interfaceTypes: { [interfaceRid]: { propertiesV3: { name: {} } } },
		objectTraits: { test: { interfaces: [{ interfaceTypeRid: interfaceRid, properties: {} }] } },
	});
	try {
		const object = await call("/schemamigrations/load/objecttypes", { objectTypeRids: [{ objectTypeRid, ontologyVersion: "version-2" }] });
		expect(object.schemaTransitions[0].objectTypeRid).toBe(objectTypeRid);
		expect(object.schemaTransitions[0].schemaTransitions[0].change).toBe("UPDATED");
		const statuses = await call("/schemamigrations/load/interfacetype/statuses", { interfaceTypeRid: interfaceRid });
		expect(statuses.statuses[0].toVersion).toBe("ri.ontology.main.ontology-version.fossantir-2");
		const compliance = await call("/schemamigrations/load/interfacetype/implementingobjecttypecompliance", { interfaceTypeRid: interfaceRid });
		expect(compliance.implementingObjectTypeCompliance[objectTypeRid]).toEqual({ type: "nonCompliant", nonCompliant: { missingProperties: ["name"] } });
		const unrelated = await call("/schemamigrations/load/interfacetype/statuses", { interfaceTypeRid: "unknown" });
		expect(unrelated.statuses).toEqual([]);
	} finally {
		if (before) await kvSet("fossantir", "ontology-changes", before);
		else await pg`delete from kv where namespace = 'fossantir' and key = 'ontology-changes'`;
	}
});
