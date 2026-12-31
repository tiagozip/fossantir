import { expect, test } from "bun:test";
import { byRid } from "../lib/store";
import compass from "../services/compass";
import gateway from "../services/graphql-gateway";
import machinery from "../services/machinery";

const home = "ri.compass.main.folder.home";

const call = async (method: string, suffix: string, value?: unknown) => {
	const url = new URL(`http://localhost/machinery/api${suffix}`);
	const response = await machinery.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => value ?? {},
	} as never);
	if (!response) throw new Error(`Unhandled ${suffix}`);
	return response;
};

const definition = (label: string) => ({
	type: "v2",
	v2: { nodes: [{ id: label }], edges: [] },
});

test("processes persist, version, roll back and register in compass", async () => {
	const name = `Process ${crypto.randomUUID().slice(0, 8)}`;
	const created = await (
		await call("POST", "/v2/process/create", {
			folderRid: home,
			name,
			definition: definition("a"),
		})
	).json();
	expect(created.metadata.version).toBe(0);
	expect(byRid(created.rid)).toMatchObject({
		name,
		type: "machinery-process",
		parent: home,
	});

	const duplicate = await call("POST", "/v2/process/create", {
		folderRid: home,
		name,
		definition: definition("a"),
	});
	expect(duplicate.status).toBe(409);

	const updated = await (
		await call("POST", `/v2/process/${created.rid}/update`, {
			expectedVersion: 0,
			definition: definition("b"),
		})
	).json();
	expect(updated.metadata.version).toBe(1);

	const stale = await call("POST", `/v2/process/${created.rid}/update`, {
		expectedVersion: 0,
		definition: definition("c"),
	});
	expect(stale.status).toBe(409);

	const rolled = await (
		await call("POST", "/v2/process/rollback", { rid: created.rid, version: 0 })
	).json();
	expect(rolled.metadata.version).toBe(2);
	expect(rolled.definition.v2.nodes[0].id).toBe("a");

	const latest = await (
		await call("GET", `/v2/process/${created.rid}/latest?branchRid=`)
	).json();
	expect(latest.metadata.version).toBe(2);
});

test("missing processes answer with the client's not found error", async () => {
	const response = await call(
		"GET",
		"/v2/process/ri.machinery.main.process.missing/latest",
	);
	expect(response.status).toBe(404);
	expect((await response.json()).errorName).toBe(
		"Machinery:MachineryProcessNotFoundV2",
	);
	const legacy = await call(
		"GET",
		"/process/ri.machinery.main.process.missing",
	);
	expect(legacy.status).toBe(404);
});

test("legacy process endpoints and edits history materialization", async () => {
	const created = await (
		await call("POST", "/process/create", {
			folderRid: home,
			name: `Legacy ${crypto.randomUUID().slice(0, 8)}`,
			definition: definition("x"),
		})
	).json();
	const fetched = await (await call("GET", `/process/${created.rid}`)).json();
	expect(fetched.metadata.rid).toBe(created.rid);
	const updated = await (
		await call("POST", `/process/${created.rid}`, {
			definition: definition("y"),
		})
	).json();
	expect(updated.metadata.version).toBe(1);

	const materialization = await (
		await call("POST", "/machinery-edits-history/create", {
			parentRid: home,
			name: "m",
			initialObjectTypeRid: "ri.ontology.main.object-type.flights",
		})
	).json();
	expect(materialization.rid).toStartWith("ri.machinery.");
});

test("machinery resource header resolves canEdit for a process", async () => {
	const created = await (
		await call("POST", "/v2/process/create", {
			folderRid: home,
			name: `Header ${crypto.randomUUID().slice(0, 8)}`,
			definition: definition("h"),
		})
	).json();
	const url = new URL("http://localhost/graphql-gateway/api/bulk");
	const query =
		"query MachineryResourceHeaderQuery($rid: RID!) { resourceMetadata(rid: $rid) { resource { _id ...F } _id } } fragment F on Resource { ... on MachineryProcess { permissions { canEdit } } _id }";
	const response = await gateway.handle({
		url,
		path: url.pathname,
		method: "POST",
		req: new Request(url, { method: "POST" }),
		body: async () => ({
			operations: { h: query },
			requests: [
				{
					hash: "h",
					name: "MachineryResourceHeaderQuery",
					variables: { rid: created.rid },
				},
			],
		}),
	} as never);
	const data = JSON.parse(((await response?.text()) ?? "").trim().slice(5));
	expect(data.data.resourceMetadata.resource.permissions.canEdit).toBe(true);
});

test("any method other than POST returns undefined for modifying endpoints", async () => {
	const createGet = await machinery.handle({
		path: "/machinery/api/v2/process/create",
		method: "GET",
		url: new URL("http://localhost/machinery/api/v2/process/create"),
	} as never);
	expect(createGet).toBeUndefined();

	const rollbackGet = await machinery.handle({
		path: "/machinery/api/v2/process/rollback",
		method: "GET",
		url: new URL("http://localhost/machinery/api/v2/process/rollback"),
	} as never);
	expect(rollbackGet).toBeUndefined();

	const updateGet = await machinery.handle({
		path: "/machinery/api/v2/process/some-rid/update",
		method: "GET",
		url: new URL("http://localhost/machinery/api/v2/process/some-rid/update"),
	} as never);
	expect(updateGet).toBeUndefined();
});

test("the home screen lists processes through compass search by type", async () => {
	const name = `Listed ${crypto.randomUUID().slice(0, 8)}`;
	const created = await (
		await call("POST", "/v2/process/create", {
			name,
			definition: definition("home"),
		})
	).json();
	const url = new URL("http://localhost/compass/api/search?limit=500");
	const response = await compass.handle({
		req: new Request(url, { method: "POST" }),
		url,
		path: url.pathname,
		method: "POST",
		body: async () => ({ filter: { type: "machinery-process" } }),
	} as never);
	const results = await response?.json();
	const found = results.find(
		(entry: { result: { rid: string } }) => entry.result.rid === created.rid,
	);
	expect(found.result).toMatchObject({ name, type: "machinery-process" });
	expect(
		results.every(
			(entry: { result: { type: string } }) =>
				entry.result.type === "machinery-process",
		),
	).toBe(true);
});
