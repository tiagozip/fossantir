import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const call = async (method: string, path: string, value: unknown = {}) => {
	const operationPath = path.startsWith("/blocks") ? path : `/blocks${path}`;
	const url = new URL(`http://localhost/marketplace/api${operationPath}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: method === "GET" ? undefined : JSON.stringify(value),
	});
	const response = await dispatch(req, url, url.pathname);
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};

const resources = [
	{ rid: "ri.d.1", kind: "dataset", name: "orders", schema: [{ name: "id", type: "STRING" }] },
	{ rid: "ri.o.1", kind: "objectType", name: "Order", backingDatasets: ["ri.d.1"], properties: [{ name: "id", type: "string" }] },
	{ rid: "ri.ext.1", kind: "dataset", name: "ext", external: true },
	{ rid: "ri.o.2", kind: "objectType", name: "Other", backingDatasets: ["ri.ext.1"] },
];

test("generate shapes derives input and output shapes from resources", async () => {
	const result = await (await call("POST", "/blocks/generate-shapes", { roots: ["ri.o.2"], resources })).json();
	expect(result.inputShapes.map((s: { rid: string }) => s.rid)).toEqual(["ri.ext.1"]);
	expect(result.outputShapes.map((s: { rid: string }) => s.rid)).toEqual(["ri.o.2"]);
	const both = await (await call("POST", "/blocks/generate-shapes-without-block", { roots: ["ri.o.1"], resources })).json();
	expect(both.outputShapes.map((s: { rid: string }) => s.rid).sort()).toEqual(["ri.d.1", "ri.o.1"]);
	const firstComparison = await (await call("POST", "/blocks/generate-shapes", { roots: ["ri.o.1"], resources })).json();
	expect(firstComparison.inputShapes).toEqual([]);
	const secondComparison = await (await call("POST", "/blocks/generate-shapes-without-block", { roots: ["ri.o.2"], resources })).json();
	expect(secondComparison.inputShapes[0].rid).toBe("ri.ext.1");
	const bad = await call("POST", "/blocks/generate-shapes", { resources, roots: ["ri.missing"] });
	expect(bad.status).toBe(400);
	expect((await bad.json()).parameters.errors[0].code).toBe("UNKNOWN_ROOT");
});

test("compass location input shapes read resources from the store", async () => {
	const home = "ri.compass.main.folder.home";
	const root = "ri.compass.main.folder.root";
	const v1 = await call("POST", "/blocks/generate-compass-location-input-shapes", { resourceRids: [home] });
	expect(v1.status).toBe(200);
	const shapes = (await v1.json()).inputShapes;
	expect(shapes[0].rid).toBe(home);
	expect(shapes[0].type).toBe("compass-folder");
	const v1Root = await (await call("POST", "/blocks/generate-compass-location-input-shapes", { resourceRids: [root] })).json();
	expect(v1Root.inputShapes[0].name).not.toBe(shapes[0].name);
	const v2 = await call("POST", "/blocks/v2/generate-compass-location-input-shapes", { resourceRids: [home] });
	expect(v2.status).toBe(200);
	const v2Shape = (await v2.json()).inputShapes[0];
	expect(v2Shape).toMatchObject({ rid: home, type: "compass-folder" });
	const v2Root = await (await call("POST", "/blocks/v2/generate-compass-location-input-shapes", { resourceRids: [root] })).json();
	expect(v2Root.inputShapes[0].name).not.toBe(v2Shape.name);
	expect((await call("POST", "/blocks/v2/generate-compass-location-input-shapes", { resourceRids: ["ri.nope.missing"] })).status).toBe(404);
});

test("block versions move through pending, commit and abort", async () => {
	const blockId = `block-${crypto.randomUUID()}`;
	const first = await (await call("POST", `/${blockId}`, { block: { inputs: ["a"], outputs: ["b"] } })).json();
	expect(first.blockVersion).toBe(1);
	expect(first.resolvedInputs).toEqual([{ id: "a", value: "a" }]);
	const second = await (await call("POST", `/${blockId}`, { block: { outputs: ["c"] } })).json();
	expect(second.blockVersion).toBe(2);
	expect((await call("GET", `/${blockId}/latest`)).status).toBe(404);
	expect((await (await call("GET", `/versions/${first.blockVersionId}/pending`)).json()).status).toBe("PENDING");
	const committed = await (await call("POST", `/versions/${first.blockVersionId}/commit-data`)).json();
	expect(committed.status).toBe("COMMITTED");
	expect((await call("GET", `/versions/${first.blockVersionId}/pending`)).status).toBe(404);
	expect((await call("POST", `/versions/${first.blockVersionId}/abort`)).status).toBe(409);
	expect((await (await call("GET", `/${blockId}/latest`)).json()).blockVersionId).toBe(first.blockVersionId);
	expect((await (await call("GET", `/${blockId}/latest-owned`)).json()).blockVersion).toBe(1);
	expect((await (await call("GET", `/versions/${first.blockVersionId}`)).json()).blockId).toBe(blockId);
	expect((await (await call("GET", `/versions/${first.blockVersionId}/owned`)).json()).blockVersionId).toBe(first.blockVersionId);
	const owned = await (await call("GET", `/${blockId}/owned`)).json();
	expect(owned.versionCount).toBe(2);
	expect(owned.versions.map((v: { status: string }) => v.status)).toEqual(["COMMITTED", "PENDING"]);
	const aborted = await (await call("POST", `/versions/${second.blockVersionId}/abort`)).json();
	expect(aborted.status).toBe("ABORTED");
	const third = await (await call("POST", `/${blockId}`, {})).json();
	const failed = await (await call("POST", `/versions/${third.blockVersionId}/data-upload-failed`, { reason: "disk" })).json();
	expect(failed).toMatchObject({ status: "FAILED", failure: { reason: "disk" } });
	expect((await call("GET", "/versions/unknown")).status).toBe(404);
});

test("concurrent creates persist distinct consecutive versions and isolate request snapshots", async () => {
	const blockId = `block-${crypto.randomUUID()}`;
	const request = { block: { inputs: ["source"], outputs: ["original"] } };
	const created = await Promise.all(Array.from({ length: 3 }, () => call("POST", `/${blockId}`, request).then((response) => response.json())));
	expect(created.map((version) => version.blockVersion).sort()).toEqual([1, 2, 3]);
	expect(new Set(created.map((version) => version.blockVersionId)).size).toBe(3);
	request.block.outputs.push("later");
	const ids = await kvGet<string[]>("marketplace-block-versions", `block:${blockId}`);
	expect(ids).toHaveLength(3);
	const stored = await kvGet<{ block: { outputs: string[] } }>("marketplace-block-versions", `version:${created[0].blockVersionId}`);
	expect(stored?.block.outputs).toEqual(["original"]);
	const ordered = created.sort((a, b) => a.blockVersion - b.blockVersion);
	await call("POST", `/versions/${ordered[0].blockVersionId}/commit-data`);
	await call("POST", `/versions/${ordered[2].blockVersionId}/abort`);
	expect((await (await call("GET", `/${blockId}/latest`)).json()).blockVersion).toBe(1);
	await call("POST", `/versions/${ordered[1].blockVersionId}/commit-data`);
	expect((await (await call("GET", `/${blockId}/latest-owned`)).json()).blockVersion).toBe(2);
});

test("router exposes block lifecycle endpoints", async () => {
	const blockId = `routed-${crypto.randomUUID()}`;
	const created = await (await call("POST", `/blocks/${blockId}`, { block: { outputs: ["result"] } })).json();
	const blockVersionId = created.blockVersionId;
	expect((await (await call("GET", `/blocks/${blockId}/owned`)).json()).versionCount).toBe(1);
	expect((await (await call("GET", `/blocks/versions/${blockVersionId}/pending`)).json()).status).toBe("PENDING");
	expect((await (await call("POST", `/blocks/versions/${blockVersionId}/commit-data`)).json()).status).toBe("COMMITTED");
	expect((await (await call("GET", `/blocks/${blockId}/latest`)).json()).blockVersionId).toBe(blockVersionId);
	expect((await (await call("GET", `/blocks/${blockId}/latest-owned`)).json()).blockVersionId).toBe(blockVersionId);
	expect((await (await call("GET", `/blocks/versions/${blockVersionId}`)).json()).status).toBe("COMMITTED");
	expect((await (await call("GET", `/blocks/versions/${blockVersionId}/owned`)).json()).blockId).toBe(blockId);
	const pending = await (await call("POST", `/blocks/${blockId}`, {})).json();
	expect((await (await call("POST", `/blocks/versions/${pending.blockVersionId}/abort`)).json()).status).toBe("ABORTED");
	const failed = await (await call("POST", `/blocks/${blockId}`, {})).json();
	expect((await (await call("POST", `/blocks/versions/${failed.blockVersionId}/data-upload-failed`, { reason: "upload" })).json()).failure.reason).toBe("upload");
});

test("concurrent terminal updates cannot both succeed", async () => {
	const created = await (await call("POST", `/block-${crypto.randomUUID()}`, {})).json();
	const results = await Promise.all([
		call("POST", `/versions/${created.blockVersionId}/abort`),
		call("POST", `/versions/${created.blockVersionId}/commit-data`),
	]);
	expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
});
