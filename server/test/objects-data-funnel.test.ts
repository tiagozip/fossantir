import { expect, test } from "bun:test";
import objectsDataFunnel from "../services/objects-data-funnel";
import { resources } from "../lib/store";
import { registerExtraSeed } from "../lib/seed-extra";

registerExtraSeed();

const call = async (path: string, method = "POST", value?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, { method });
	const response = await objectsDataFunnel.handle({
		req,
		url,
		path: url.pathname,
		method,
		body: async () => value,
	});
	if (response) {
		const json = await response.json();
		return { status: response.status, body: json };
	}
	return { status: 404, body: null };
};

test("objects data funnel: view policies", async () => {
	const res = await call(
		"/objects-data-funnel/api/view/policiesV3",
		"POST",
		{},
	);
	expect(res.status).toBe(200);
	expect(res.body).toEqual({ policies: [] });
});

test("objects data funnel: currentV4 and currentStreamV3", async () => {
	const ds = resources.find((r) => r.type === "dataset");
	if (!ds) throw new Error("No dataset found");
	const rid = `ri.ontology.main.object-type.${ds.name}`;

	const currentV4 = await call(
		"/objects-data-funnel/api/view/currentV4",
		"POST",
		{
			objectTypes: [{ rid }],
		},
	);
	expect(currentV4.status).toBe(200);
	expect(currentV4.body).toEqual({
		views: [
			{
				locator: { rid },
				resolved: { ref: null, views: [] },
			},
		],
	});

	const currentStream = await call(
		"/objects-data-funnel/api/view/currentStreamV3",
		"POST",
		{
			objectTypes: [{ rid }],
		},
	);
	expect(currentStream.status).toBe(200);
	expect(currentStream.body).toEqual({
		views: [
			{
				locator: { rid },
				resolved: { ref: null, views: [] },
			},
		],
	});
});

test("objects data funnel: snapshot", async () => {
	const ds = resources.find((r) => r.type === "dataset");
	const rid = `ri.ontology.main.object-type.${ds!.name}`;
	const snapshot = await call("/objects-data-funnel/api/view/snapshot", "PUT", {
		objectTypes: [{ rid }],
	});
	expect(snapshot.status).toBe(200);
	expect(typeof snapshot.body.snapshotId).toBe("string");
	const view = await call("/objects-data-funnel/api/view/currentV4", "POST", {
		snapshotId: snapshot.body.snapshotId,
	});
	expect(view.status).toBe(200);
	const missing = await call("/objects-data-funnel/api/view/currentV4", "POST", {
		snapshotId: "nope",
	});
	expect(missing.status).toBe(404);
	const bad = await call("/objects-data-funnel/api/view/snapshot", "PUT", {
		objectTypes: [{ rid: "ri.ontology.main.object-type.absent" }],
	});
	expect(bad.status).toBe(404);
});
