import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { saveState, type Collection } from "../lib/compass-state";
import { resources } from "../lib/store";
import { compassExtras } from "../services/compass-extras";

const call = async (path: string, method = "GET", payload?: unknown) => {
	const url = new URL(`http://localhost/compass/api${path}`);
	const response = await compassExtras.handle({
		req: new Request(url, { method }), url, path: url.pathname, method,
		body: async () => payload,
	});
	if (!response) throw new Error(`unhandled ${path}`);
	expect(response.status).toBeLessThan(300);
	return response;
};

const read = async (path: string, method = "GET", payload?: unknown) =>
	(await call(path, method, payload)).json();

test("collection children and resource membership follow writes; deleting order persists unordered state", async () => {
	const first = resources[0].rid;
	const second = resources[1].rid;
	const rid = await read("/collections", "POST", { name: `operations-${crypto.randomUUID()}` });
	try {
		await call("/batch/collections/resources/update", "POST", {
			diffType: "ADD", collectionsToUpdatingResources: { [rid]: [first, second] },
		});
		expect((await read("/batch/collections/resources", "PUT", { resourceRids: [first] }))[first]).toContain(rid);
		expect((await read("/batch/collections/children", "POST", [rid]))[rid].values).toEqual([{ childRid: first }, { childRid: second }]);
		expect((await read(`/collections/${rid}/children`)).values).toEqual([{ childRid: first }, { childRid: second }]);
		const project = await read("/collections/project", "POST", [first]);
		expect(project[first].map((entry: { rid: string }) => entry.rid)).toContain(rid);
		await call(`/collections/${rid}/resources/order`, "PUT", { collectionChildRids: [second, first] });
		expect((await read(`/collections/${rid}/children`)).values[0].childRid).toBe(second);
		await call(`/collections/${rid}/resources/order`, "DELETE");
		await saveState();
		const stored = await kvGet<{ collections: Collection[] }>("compass", "state");
		expect(stored?.collections.find((entry) => entry.rid === rid)?.isOrdered).toBe(false);
		await call("/batch/collections/resources/update", "POST", {
			diffType: "REMOVE", collectionsToUpdatingResources: { [rid]: [first] },
		});
		expect((await read("/batch/collections/children", "POST", [rid]))[rid].values).toEqual([{ childRid: second }]);
		expect((await read("/batch/collections/resources", "PUT", [first]))[first]).not.toContain(rid);
		expect((await read("/collections/project", "POST", [first]))[first].map((entry: { rid: string }) => entry.rid)).not.toContain(rid);
	} finally {
		await call(`/collections/${rid}`, "DELETE");
		await saveState();
	}
});
