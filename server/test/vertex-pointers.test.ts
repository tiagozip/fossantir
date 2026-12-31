import { expect, test } from "bun:test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resources } from "../lib/store";

process.env.FOSSANTIR_VERTEX_DB = join(
	tmpdir(),
	`vertex-pointers-${crypto.randomUUID()}.sqlite`,
);
const { default: vertex } = await import("../services/vertex");

const call = async (path: string, method: string, payload?: unknown) => {
	const url = new URL(`http://localhost/opus-server/api/graph/v2${path}`);
	const response = await vertex.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => payload,
	});
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return {
		status: response.status,
		data: response.status === 204 ? undefined : await response.json(),
	};
};

const folder = resources.find((item) => item.type === "compass-project");
const objectRid = "ri.phonograph2-objects.main.object.flights.1";
const graphBody = (name: string) => ({
	name,
	parentFolderRid: folder?.rid,
	subGraphs: { root: { nodes: [] } },
	graphState: { rootGraph: "root" },
});

test("graph pointers publish, resolve by object, subject and type, and keep history", async () => {
	const empty = await call(
		`/pointer/object/${encodeURIComponent(objectRid)}`,
		"GET",
	);
	expect(empty.data).toEqual({ graphPointers: [], nextPageToken: null });

	const first = (await call("/graph", "POST", graphBody("pointer graph one")))
		.data.graphRid as string;
	const created = await call("/pointer", "POST", {
		graphRid: first,
		subject: { objectRid },
		name: "flight graph",
		projectRid: folder?.rid,
		publishMessage: "Initial publish.",
	});
	expect(created.status).toBe(200);
	const pointer = created.data.graphPointer;
	expect(pointer.graphRid).toBe(first);
	expect(pointer.subject).toEqual({ objectRid });
	expect(pointer.graphPointerRid).toMatch(/^ri\.opus\.main\.graph-pointer\./);

	const duplicate = await call("/pointer", "POST", {
		graphRid: first,
		subject: { objectRid },
		name: "again",
		projectRid: folder?.rid,
	});
	expect(duplicate.status).toBe(409);

	const byObject = await call(
		`/pointer/object/${encodeURIComponent(objectRid)}`,
		"GET",
	);
	expect(byObject.data.graphPointers.map((p: any) => p.graphPointerRid)).toEqual([
		pointer.graphPointerRid,
	]);

	const byType = await call(
		"/pointer/object-type/ri.ontology.main.object-type.flights",
		"GET",
	);
	expect(byType.data.graphPointers).toHaveLength(1);
	const otherType = await call(
		"/pointer/object-type/ri.ontology.main.object-type.airports",
		"GET",
	);
	expect(otherType.data.graphPointers).toHaveLength(0);

	const bySubject = await call(
		`/pointer/${encodeURIComponent(String(folder?.rid))}/subject/${encodeURIComponent(objectRid)}`,
		"GET",
	);
	expect(bySubject.data.graphPointerRid).toBe(pointer.graphPointerRid);
	const missing = await call(
		`/pointer/${encodeURIComponent(String(folder?.rid))}/subject/nothing`,
		"GET",
	);
	expect(missing.data).toBeNull();

	const second = (await call("/graph", "POST", graphBody("pointer graph two")))
		.data.graphRid as string;
	const published = await call(`/graph/${second}/publish`, "POST", {
		graphPointerRid: pointer.graphPointerRid,
		publishMessage: "second",
		subGraphMerges: {},
	});
	expect(published.data.type).toBe("success");
	expect(published.data.success.graphPointer.graphRid).toBe(second);

	const opened = await call(`/pointer/${pointer.graphPointerRid}/graph`, "GET");
	expect(opened.data.pointer.graphRid).toBe(second);
	expect(opened.data.graph.metadata.graphRid).toBe(second);

	const history = await call(`/pointer/${pointer.graphPointerRid}/history`, "GET");
	expect(history.data.graphs.map((g: any) => g.graphRid)).toEqual([second, first]);
	expect(history.data.graphs[0].publishedStatus.published.version).toBe(2);
	expect(history.data.graphs[0].changelog).toBe("second");

	const reverted = await call(`/graph/${first}/revert`, "PUT", {
		graphPointerRid: pointer.graphPointerRid,
		revertMessage: "back",
	});
	expect(reverted.data.graphPointer.graphRid).toBe(first);

	const meta = await call(`/graph/${second}/metadata`, "GET");
	expect(meta.data.graphMetadata.graphRid).toBe(second);

	const renamed = await call(`/pointer/${pointer.graphPointerRid}`, "PUT", {
		name: "renamed",
	});
	expect(renamed.data.graphPointer.name).toBe("renamed");
	const bulk = await call("/pointers", "POST", {
		graphPointerRids: [pointer.graphPointerRid, "ri.opus.main.graph-pointer.x"],
	});
	expect(Object.keys(bulk.data.graphPointers)).toEqual([pointer.graphPointerRid]);
	expect((await call("/pointer/ri.opus.main.graph-pointer.x", "GET")).data).toBeNull();
});
