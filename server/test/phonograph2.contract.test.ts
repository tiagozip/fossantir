import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";

const prefix = "/phonograph2/api";
const unknownTable = "ri.table.main.table.contract-unknown";
const unknownObject = "ri.obj.contract-unknown";

beforeAll(async () => {
	await loadServices();
});

const call = async (method: string, path: string, value?: unknown) => {
	const url = new URL(`http://localhost${prefix}${path}`);
	const response = await dispatch(
		new Request(url, {
			method,
			headers: { "content-type": "application/json" },
			body: value === undefined ? undefined : JSON.stringify(value),
		}),
		url,
		url.pathname,
	);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

test("GET objects/registry/ontology/all lists partial object type versions", async () => {
	const body = (await (await call("GET", "/objects/registry/ontology/all")).json()) as {
		partialObjectTypeVersions: Record<
			string,
			{ objectTypeId: string; objectTypeRid: string; ontologyVersion: string }
		>;
	};
	const entries = Object.values(body.partialObjectTypeVersions);
	expect(entries.length).toBeGreaterThan(0);
	for (const entry of entries) {
		expect(typeof entry.objectTypeId).toBe("string");
		expect(entry.objectTypeRid).toMatch(/^ri\.ontology\./);
		expect(typeof entry.ontologyVersion).toBe("string");
	}
});

test("GET objects/registry/relations/{id} answers 204 for an unregistered relation", async () => {
	const res = await call("GET", "/objects/registry/relations/ri.ontology.main.relation.contract-unknown");
	expect(res.status).toBe(204);
});

test("POST bulk registry metadata endpoints answer an empty map for unknown ids", async () => {
	const cases: Array<[string, unknown]> = [
		["/objects/registry/bulk/relations/metadata", { relationIds: [unknownObject] }],
		["/objects/registry/bulk/objectTypes/metadata", { objectTypeIds: [unknownObject] }],
	];
	for (const [path, body] of cases) {
		const res = await call("POST", path, body);
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({});
	}
});

test("GET registry/tables/{rid}/metadata answers 204 for an unknown table", async () => {
	const res = await call("GET", `/registry/tables/${unknownTable}/metadata`);
	expect(res.status).toBe(204);
});

test("POST registry/bulk/tables/stalenessMetadata wraps the map in tableStalenessMetadatas", async () => {
	const res = await call("POST", "/registry/bulk/tables/stalenessMetadata", {
		tableRids: [unknownTable],
	});
	const body = (await res.json()) as { tableStalenessMetadatas: Record<string, unknown> };
	expect(typeof body.tableStalenessMetadatas).toBe("object");
});

test("GET reindexJob/tables/{rid} answers 204 when no job is running", async () => {
	const res = await call("GET", `/reindexJob/tables/${unknownTable}`);
	expect(res.status).toBe(204);
});

test("POST reindexJob/bulk/manage/tables answers an object for the requested tables", async () => {
	const res = await call("POST", "/reindexJob/bulk/manage/tables", {
		tableRids: [unknownTable],
	});
	expect(res.status).toBe(200);
	expect(typeof (await res.json())).toBe("object");
});

test("POST storage/load endpoints answer objects for unknown links and objects", async () => {
	const cases: Array<[string, unknown]> = [
		["/storage/load/links/presence", { links: [] }],
		["/storage/load/objectsByLocators", { objectLocators: [] }],
		["/storage/load/partial/objects", { objectRids: [], propertyNames: [] }],
	];
	for (const [path, body] of cases) {
		const res = await call("POST", path, body);
		expect(res.status).toBe(200);
		expect(typeof (await res.json())).toBe("object");
	}
});

test("GET storage/edits events for an object answer an empty page", async () => {
	for (const path of [
		`/storage/edits/events/objects/${unknownObject}`,
		`/storage/edits/reverseEvents/objects/${unknownObject}`,
	]) {
		const body = (await (await call("GET", path)).json()) as {
			events: unknown[];
			nextPageToken: unknown;
		};
		expect(body.events).toEqual([]);
		expect(body.nextPageToken).toBeNull();
	}
});
