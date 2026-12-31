import { expect, test } from "bun:test";
import { pg } from "../db";
import { byRid } from "../lib/store";
import { userContext, fallbackUser } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

const base = "/language-model-service/api/semantics/v1";
const operations = [
	["PUT", "/semantics/v1/createIndexAndResource/{indexLocator}/v2"],
	["POST", "/semantics/v1/documents/search"],
	["GET", "/semantics/v1/indexes"],
	["PUT", "/semantics/v1/indexes"],
	["DELETE", "/semantics/v1/indexes/{indexRid}"],
	["GET", "/semantics/v1/indexes/{indexRid}"],
	["PUT", "/semantics/v1/indexes/{indexRid}"],
	["POST", "/semantics/v1/indexes/{indexRid}/documents/get"],
	["GET", "/semantics/v1/indexes/{indexRid}/documents/get-all-ids"],
	["POST", "/semantics/v1/indexes/{indexRid}/documents/get-all-ids"],
	["POST", "/semantics/v1/indexes/{indexRid}/documents/getWithEmbeddings"],
	["POST", "/semantics/v1/indexes/{indexRid}/documents/search"],
	["POST", "/semantics/v1/indexes/{indexRid}/documents/search-bulk"],
	["POST", "/semantics/v1/indexes/{indexRid}/documents/update"],
	["POST", "/semantics/v1/indexes/{indexRid}/documents/updateWithEmbeddings"],
	["PUT", "/semantics/v1/indexes/{indexRid}/v2"],
];
const covered = new Set<string>();
const call = async (method: string, path: string, input?: unknown) => {
	const url = new URL(base + path, "http://localhost");
	const req = new Request(url, { method, ...(input === undefined ? {} : { body: JSON.stringify(input), headers: { "content-type": "application/json" } }) });
	const response = await dispatch(req, url, url.pathname);
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	if (response.ok) {
		const operation = operations.find(([verb, template]) => verb === method && new RegExp(`^/language-model-service/api${template.replace(/\{[^}]+\}/g, "[^/]+")}$`).test(url.pathname));
		if (!operation) throw new Error(`Missing contract for ${method} ${path}`);
		covered.add(operation.join(" "));
	}
	return { status: response.status, body: response.status === 204 ? undefined : await response.json() };
};

test("semantic indexes persist documents, rank searches and cascade deletes", async () => {
	await loadServices();
	const rid = `ri.language-model-service.main.semantic-index.${crypto.randomUUID()}`;
	const second = `${rid}-second`;
	const resource = `${rid}-resource`;
	const path = `/indexes/${rid}`;
	const secondPath = `/indexes/${second}`;
	const make = await call("PUT", path, { name: "stars" });
	expect(make.status).toBe(200);
	expect(make.body.indexRid).toBe(rid);
	expect((await pg`select config from semantic_search_indexes where rid = ${rid}`)[0].config).toEqual({ name: "stars" });
	expect((await call("PUT", path, {})).status).toBe(409);
	const secondConfig = { name: "other", description: "separate index", model: { type: "local" } };
	expect((await call("PUT", `${secondPath}/v2`, { config: secondConfig })).status).toBe(200);
	expect((await call("GET", secondPath)).body).toEqual({ ...secondConfig, indexRid: second });
	expect((await pg`select config from semantic_search_indexes where rid = ${second}`)[0].config).toEqual(secondConfig);
	expect((await call("PUT", `/createIndexAndResource/${resource}/v2`, { name: "visible" })).status).toBe(200);
	expect(byRid(resource)?.name).toBe("visible");
	expect((await pg`select name, type from resources where rid = ${resource}`)[0]).toMatchObject({ name: "visible", type: "semantic-search-index" });
	const scoped = await call("PUT", "/indexes", { name: "mine" });
	expect(scoped.status).toBe(200);
	const scopedRid = scoped.body.indexRid;
	expect((await call("GET", path)).body.name).toBe("stars");
	expect((await call("GET", `/indexes?indexRids=${rid}&indexRids=${second}`)).body.indexes.map((x: { indexRid: string }) => x.indexRid).sort()).toEqual([rid, second].sort());
	expect((await call("GET", `/indexes?indexRids=${rid},${second}&indexRids=${rid}`)).body.indexes.map((x: { indexRid: string }) => x.indexRid).sort()).toEqual([rid, second].sort());
 expect((await call("GET", `/indexes?indexRids=${rid}-missing`)).body.indexes).toEqual([]);
 await userContext.run({ ...fallbackUser, id: "another-user" }, async () => {
		expect((await call("GET", `/indexes/${scopedRid}`)).status).toBe(404);
  expect((await call("GET", `/indexes?indexRids=${scopedRid}&indexRids=${rid}`)).body.indexes.map((x: { indexRid: string }) => x.indexRid)).toEqual([rid]);
	});
	const update = await call("POST", `${path}/documents/update`, { documents: [
		{ documentId: "a", text: "telescope observes stars", metadata: { topic: "space", url: "/stars" } },
		{ documentId: "b", text: "bananas grow in an orchard", metadata: { topic: "fruit" } },
	] });
	expect(update.body.updatedDocuments).toEqual(["a", "b"]);
	const got = await call("POST", `${path}/documents/get`, { documents: ["a", "missing"] });
	expect(got.body.documents).toEqual([{ documentId: "a", text: "telescope observes stars", metadata: { topic: "space", url: "/stars" } }]);
	const gotEmbeddings = await call("POST", `${path}/documents/getWithEmbeddings`, { documents: ["a"] });
	expect(gotEmbeddings.body.documents[0].embedding).toHaveLength(384);
	expect((await pg`select document from semantic_search_documents where index_rid = ${rid} and document_id = 'a'`)[0].document).toEqual(got.body.documents[0]);
	expect((await call("GET", `${path}/documents/get-all-ids`)).body.documents).toEqual(["a", "b"]);
	const firstPage = await call("POST", `${path}/documents/get-all-ids`, { pageSize: 1 });
	expect(firstPage.body).toEqual({ documents: ["a"], nextPageToken: "a" });
	expect((await call("POST", `${path}/documents/get-all-ids`, { pageSize: 1, pageToken: firstPage.body.nextPageToken })).body.documents).toEqual(["b"]);
	const search = await call("POST", `${path}/documents/search`, { query: "telescope stars", limit: 1 });
	expect(search.body.results[0].documentId).toBe("a");
	const bulk = await call("POST", `${path}/documents/search-bulk`, { queries: [{ query: "stars", limit: 1 }, { query: "orchard", limit: 1 }] });
	expect(bulk.body.results.map((row: { results: { documentId: string }[] }) => row.results[0].documentId)).toEqual(["a", "b"]);
	await call("POST", `${secondPath}/documents/update`, { documents: [{ documentId: "c", text: "telescope galaxy", metadata: { topic: "space" } }] });
	const multi = await call("POST", "/documents/search", { indexRids: [rid, second], query: "telescope", filter: { topic: "space" } });
	expect(multi.body.results.map((row: { documentId: string }) => row.documentId).sort()).toEqual(["a", "c"]);
	expect(Object.fromEntries(multi.body.results.map((row: { documentId: string; indexRid: string }) => [row.documentId, row.indexRid]))).toEqual({ a: rid, c: second });
	const unknown = await call("POST", "/documents/search", { indexRids: [rid, `${rid}-missing`], query: "telescope" });
	expect(unknown.status).toBe(404);
	expect(unknown.body.errorName).toBe("SemanticSearch:IndexNotFound");
	const small = `${rid}-vectors`;
	await call("PUT", `/indexes/${small}`, { dimensions: 2 });
	expect((await call("POST", `/indexes/${small}/documents/updateWithEmbeddings`, { documents: [
		{ documentId: "x", text: "first", embedding: [1, 0] },
		{ documentId: "y", text: "second", embedding: [0, 1] },
	] })).status).toBe(200);
	const ranked = await call("POST", `/indexes/${small}/documents/search`, { embedding: [0, 1], limit: 2 });
	expect(ranked.status).toBe(200);
	expect(ranked.body.results.map((row: { documentId: string; score: number }) => [row.documentId, row.score])).toEqual([["y", 1], ["x", 0]]);
	expect((await call("POST", `/indexes/${small}/documents/search`, { embedding: [1, 0], limit: 1 })).body.results.map((row: { documentId: string }) => row.documentId)).toEqual(["x"]);
	const swapped = await call("POST", `/indexes/${small}/documents/updateWithEmbeddings`, { documents: [
		{ documentId: "x", text: "rotated", embedding: [0, 1], metadata: { revision: 2 } },
	] });
	expect(swapped.status).toBe(200);
	expect((await call("POST", `/indexes/${small}/documents/search-bulk`, { queries: [
		{ embedding: [0, 1], filter: { revision: 2 } },
		{ embedding: [1, 0], filter: { revision: 1 } },
	] })).body.results.map((row: { results: { documentId: string; score: number }[] }) => row.results.map(({ documentId, score }) => [documentId, score]))).toEqual([[["x", 1]], []]);
	expect((await call("POST", `${path}/documents/search`, { query: "telescope", filter: { topic: "missing" } })).body.results).toEqual([]);
	expect((await call("POST", `${secondPath}/documents/get`, { documents: ["a", "b"] })).body.documents).toEqual([]);
	expect((await call("POST", `${path}/documents/get-all-ids`, { pageSize: 0 })).status).toBe(400);
	expect((await call("POST", `/indexes/${small}/documents/updateWithEmbeddings`, { documents: [{ documentId: "z", text: "bad", embedding: [1] }] })).status).toBe(400);
	expect((await call("POST", `/indexes/${small}/documents/updateWithEmbeddings`, { deletedDocuments: ["x"], documents: [{ documentId: "y", text: "invalid", embedding: [1, 2, 3] }] })).status).toBe(400);
	expect((await call("POST", `/indexes/${small}/documents/getWithEmbeddings`, { documents: ["x", "y"] })).body.documents).toEqual([
		{ documentId: "x", text: "rotated", metadata: { revision: 2 }, embedding: [0, 1] },
		{ documentId: "y", text: "second", metadata: {}, embedding: [0, 1] },
	]);
	expect((await call("POST", `${path}/documents/update`, { documents: [{ documentId: "b", text: "updated orchard", metadata: { topic: "fruit" } }], deletedDocuments: ["a"] })).status).toBe(200);
	expect((await call("POST", `${path}/documents/get`, { documents: ["b"] })).body.documents[0].text).toBe("updated orchard");
	expect((await call("GET", `${path}/documents/get-all-ids`)).body.documents).toEqual(["b"]);
	for (const id of [rid, second, resource, scopedRid, small]) expect((await call("DELETE", `/indexes/${id}`)).status).toBe(204);
	expect(byRid(resource)).toBeUndefined();
	expect((await call("GET", path)).status).toBe(404);
	expect(await pg`select * from semantic_search_documents where index_rid = ${rid}`).toHaveLength(0);
	expect(await pg`select * from resources where rid = ${resource}`).toHaveLength(0);
	expect(covered.size).toBe(16);
});

test("semantic first writes serialize dimensions and deletion-only updates persist", async () => {
	await loadServices();
	const rid = `ri.language-model-service.main.semantic-index.${crypto.randomUUID()}`;
	const path = `/indexes/${rid}`;
	expect((await call("PUT", path, { name: "concurrent" })).status).toBe(200);
	try {
		const writes = await Promise.all([
			call("POST", `${path}/documents/updateWithEmbeddings`, { documents: [{ documentId: "two", text: "two dimensions", embedding: [1, 0] }] }),
			call("POST", `${path}/documents/updateWithEmbeddings`, { documents: [{ documentId: "three", text: "three dimensions", embedding: [1, 0, 0] }] }),
		]);
		expect(writes.map((result) => result.status).sort()).toEqual([200, 400]);
		const winner = writes[0].status === 200 ? "two" : "three";
		const dimensions = winner === "two" ? 2 : 3;
		expect((await call("GET", path)).body.dimensions).toBe(dimensions);
		const stored = await call("POST", `${path}/documents/getWithEmbeddings`, { documents: ["two", "three"] });
		expect(stored.body.documents).toHaveLength(1);
		expect(stored.body.documents[0].documentId).toBe(winner);
		expect(stored.body.documents[0].embedding).toHaveLength(dimensions);
		expect((await pg`select document_id from semantic_search_documents where index_rid = ${rid}`).map((row) => row.document_id)).toEqual([winner]);
		const deleted = await call("POST", `${path}/documents/updateWithEmbeddings`, { documents: [], deletedDocuments: [winner] });
		expect(deleted.status).toBe(200);
		expect(deleted.body).toEqual({ updatedDocuments: [], deletedDocuments: [winner] });
		expect((await call("GET", `${path}/documents/get-all-ids`)).body.documents).toEqual([]);
		expect((await call("POST", `${path}/documents/search`, { embedding: Array.from({ length: dimensions }, () => 1) })).body.results).toEqual([]);
		expect((await call("GET", path)).body.dimensions).toBe(dimensions);
		expect(await pg`select document_id from semantic_search_documents where index_rid = ${rid}`).toHaveLength(0);
	} finally {
		expect((await call("DELETE", path)).status).toBe(204);
	}
});
