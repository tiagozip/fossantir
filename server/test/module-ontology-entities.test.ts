import { expect, test } from "bun:test";
import workshop from "../services/workshop";

const call = async (path: string, method = "POST", payload: unknown = {}) => {
	const url = new URL(`http://localhost/carbon-server/api${path}`);
	const response = await workshop.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => payload,
	});
	if (!response) throw new Error(`Unhandled ${path}`);
	return { status: response.status, data: await response.json() };
};

test("registering ontology entities stores referenced object types on the module", async () => {
	const created = await call("/modules/v2", "POST", {
		defaultName: "Entities test",
	});
	const { rid } = created.data.module;
	const empty = await call(
		`/modules/${rid}/ontologyEntities/0.0.1`,
		"POST",
		{},
	);
	expect(empty.status).toBe(200);
	expect(empty.data).toEqual({ objectTypes: {} });
	const referenced = {
		objectTypes: { "ri.ontology.main.object-type.orders": { count: 1 } },
		linkTypes: [],
		actionTypes: [],
		functions: [],
		workshops: [],
		notepads: [],
		quiverDashboards: [],
	};
	const registered = await call(
		`/modules/${rid}/ontologyEntities/0.0.2`,
		"POST",
		{
			ontologyEntitiesUsed: referenced,
		},
	);
	expect(registered.data).toEqual({ objectTypes: referenced.objectTypes });
	const metadata = await call("/modules/v2/metadata", "POST", {
		requests: [
			{ moduleRid: rid, moduleVersion: { type: "latest", latest: {} } },
		],
	});
	expect(metadata.data.responses[0].metadata.ontologyEntitiesUsed).toEqual(
		referenced,
	);
});

test("ontology entities for an unknown module return 404", async () => {
	const missing = await call(
		"/modules/ri.workshop.main.module.missing/ontologyEntities/0.0.1",
		"POST",
		{},
	);
	expect(missing.status).toBe(404);
});
