import { expect, test } from "bun:test";
import { migrate, pg } from "../db";
import service from "../services/openapi-generate";

const call = async (objectTypeRids: string[]) => {
	const url = new URL("http://localhost/ai-fde/api/openapi/generate");
	const response = await service.handle({ method: "POST", path: url.pathname, url, req: new Request(url, { method: "POST" }), body: async () => ({ objectTypeRids }) });
	if (!response) throw new Error("unhandled OpenAPI generation");
	expect(response.status).toBe(200);
	expect(response.headers.get("content-type")).toBe("application/octet-stream");
	return response.json();
};

test("OpenAPI generation reflects persisted object type schemas and selection", async () => {
	await migrate();
	const id = `test_${crypto.randomUUID().replaceAll("-", "")}`;
	const rid = `ri.ontology.main.object-type.${id}`;
	await pg`insert into object_types (id, rid, dataset_rid, primary_key, properties) values (${id}, ${rid}, 'ri.foundry.main.dataset.test', 'id', ${[{ name: "id", type: "STRING" }, { name: "count", type: "LONG" }] as object})`;
	try {
		const spec = await call([rid]);
		expect(spec.openapi).toBe("3.0.3");
		expect(spec.components.schemas[id].properties.count.type).toBe("integer");
		expect(spec.components.schemas[id].required).toEqual(["id"]);
		expect(spec.paths[`/api/v2/ontologies/{ontologyRid}/objects/${id}`].get.operationId).toBe(`list_${id}`);
		expect((await call([])).paths).toEqual({});
		await pg`update object_types set properties = ${[{ name: "id", type: "STRING" }, { name: "count", type: "DOUBLE" }] as object} where id = ${id}`;
		expect((await call([rid])).components.schemas[id].properties.count.type).toBe("number");
	} finally {
		await pg`delete from object_types where id = ${id}`;
	}
});
