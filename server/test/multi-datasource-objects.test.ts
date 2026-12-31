import { expect, test } from "bun:test";
import { pg } from "../db";
import { commitCsv, createDatasetAt } from "../lib/dataset-write";
import { flush, type Field } from "../lib/store";
import type { Service } from "../router";
import metadata from "../services/ontology-metadata";
import objects from "../services/ontology-v2-objects";
import { objectTypes, resolveIdentifier } from "../services/phonograph2-objects";

const call = async (service: Service, path: string, method: string, data?: unknown) => {
	const url = new URL(`http://localhost${service.prefix}${path}`);
	const response = await service.handle({ url, path: url.pathname, method, req: new Request(url, { method }), body: async () => data ?? {} });
	if (!response) throw new Error(`unhandled ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};
const field = (name: string, type = "STRING"): Field => ({ name, type, nullable: true });

test("joins multiple backing datasets by mapped primary key and reads updated source snapshots", async () => {
	const id = `Joined_${crypto.randomUUID().replaceAll("-", "")}`;
	const left = createDatasetAt(`${id}_names`);
	const right = createDatasetAt(`${id}_scores`);
	const names = [field("person_id"), field("full_name")];
	const scores = [field("account_id"), field("score", "INTEGER")];
	commitCsv(left, "master", "SNAPSHOT", "person_id,full_name\na,Ada\nb,Bo\n", names);
	commitCsv(right, "master", "SNAPSHOT", "account_id,score\nc,30\na,10\n", scores);
	const sources = [
		{ datasetRid: left, propertyMapping: { id: "person_id", name: "full_name" } },
		{ datasetRid: right, propertyMapping: { id: "account_id", score: "score" } },
	];
	await call(metadata, "/ontology/v2/modify", "POST", {
		objectTypes: { [id]: { type: "create", create: { objectType: {
			id, apiName: id, primaryKeys: ["id"], titlePropertyTypeId: "name",
			propertyTypes: Object.fromEntries(["id", "name", "score"].map((name) => [name, { id: name, type: { type: name === "score" ? "integer" : "string" } }])),
		} } } },
		objectTypeDatasources: { [id]: sources.map((source) => ({ type: "create", create: { objectTypeDatasourceDefinition: { type: "datasetV2", datasetV2: { ...source, propertyMapping: Object.fromEntries(Object.entries(source.propertyMapping).map(([key, column]) => [key, { type: "column", column }])) } } } })) },
	});
	await flush();
	const [persisted] = await pg`select datasources from object_types where id = ${id}`;
	expect(persisted.datasources.map((source: { datasetRid: string }) => source.datasetRid)).toEqual([left, right]);
	const base = `/default/objects/${id}`;
	const page = await call(objects, base, "GET");
	expect(page.totalCount).toBe("3");
	expect(page.data).toMatchObject([
		{ id: "a", name: "Ada", score: 10 },
		{ id: "b", name: "Bo" },
		{ id: "c", score: 30 },
	]);
	expect(page.data[1].score).toBeUndefined();
	expect(page.data[2].name).toBeUndefined();
	const filtered = await call(objects, `${base}/search`, "POST", { where: { type: "gt", field: "score", value: 20 } });
	expect(filtered.data.map((row: { id: string }) => row.id)).toEqual(["c"]);
	const loaded = await call(metadata, "/ontology/ontology/bulkLoadEntities", "POST", { objectTypes: [{ identifier: { objectTypeId: id } }] });
	expect(loaded.objectTypes[0].datasources).toHaveLength(2);
	expect(loaded.objectTypes[0].datasources[1].datasource.dataset.propertyMapping[`ri.ontology.main.property.${id}.id`]).toBe("account_id");
	expect(objectTypes().find((type) => type.id === id)?.fields.map((field) => field.name)).toEqual(["id", "name", "score"]);
	const identifier = { objectTypeId: id, primaryKey: { id: { type: "string", string: "a" } } };
	expect((await resolveIdentifier(identifier))?.row).toMatchObject({ id: "a", name: "Ada", score: "10" });
	commitCsv(right, "master", "SNAPSHOT", "account_id,score\na,99\nd,40\n", scores);
	expect((await call(objects, `${base}/a`, "GET")).score).toBe(99);
	const after = await call(objects, base, "GET");
	expect(after.data.map((row: { id: string }) => row.id)).toEqual(["a", "b", "d"]);
	expect((await resolveIdentifier(identifier))?.row.score).toBe("99");
});
