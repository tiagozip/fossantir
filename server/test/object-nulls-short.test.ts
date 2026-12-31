import { expect, test } from "bun:test";
import { files, resources, schemas, transactions } from "../lib/store";
import objects from "../services/object-set-service";
import phonograph from "../services/phonograph2-objects";

const suffix = crypto.randomUUID().slice(0, 6);
const name = `nulls_${suffix}`;
const rid = `ri.foundry.main.dataset.${name}`;
const txn = `${rid}.txn1`;

const seed = (content: string) => {
	const now = new Date().toISOString();
	resources.push({
		rid,
		name,
		type: "dataset",
		parent: "ri.compass.main.folder.root",
		createdBy: "test",
		createdAt: now,
		updatedAt: now,
	});
	schemas.push({
		datasetRid: rid,
		branchId: "master",
		fields: [
			{ name: "id", type: "STRING", nullable: false },
			{ name: "small", type: "SHORT", nullable: true },
			{ name: "note", type: "STRING", nullable: true },
		],
	});
	transactions.push({
		rid: txn,
		datasetRid: rid,
		branchId: "master",
		status: "COMMITTED",
		type: "SNAPSHOT",
		startedAt: now,
		closedAt: now,
	});
	files.push({
		datasetRid: rid,
		transactionRid: txn,
		path: "data.csv",
		sizeBytes: content.length,
		content,
	});
};

test("object payloads omit null properties and serve SHORT as integer, the only forms the client value visitor accepts", async () => {
	seed("id,small,note\na,7,\nb,,hello\n");
	const url = new URL("http://localhost/object-set-service/api/objectSets/objects/top/initial");
	const response = await objects.handle({
		req: new Request(url, { method: "PUT" }),
		url,
		path: url.pathname,
		method: "PUT",
		body: async () => ({
			objectSet: { type: "base", base: { objectTypeId: name } },
			sort: [{ propertyId: "id", sortOrder: "ASCENDING" }],
			pageSize: 10,
		}),
	});
	const page = await (response as Response).json();
	const [a, b] = page.results;
	const prop = (object: any, field: string) =>
		object.properties[`ri.ontology.main.property.${name}.${field}`];
	expect(prop(a, "small")).toEqual({ type: "integer", integer: 7 });
	expect(prop(a, "note")).toBeUndefined();
	expect(prop(b, "small")).toBeUndefined();
	expect(prop(b, "note")).toEqual({ type: "string", string: "hello" });

	const listUrl = new URL(`http://localhost/phonograph2/api/objects/types/${name}/objects`);
	const listed = await phonograph.handle({
		req: new Request(listUrl),
		url: listUrl,
		path: listUrl.pathname,
		method: "GET",
		body: async () => ({}),
	});
	const text = await (listed as Response).text();
	expect(text).not.toContain('"short"');
	expect(text).not.toContain('"null"');
});
