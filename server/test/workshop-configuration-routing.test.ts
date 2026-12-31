import { expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";

const call = async (path: string, method: string, body?: unknown) => {
	const url = new URL(`http://localhost/carbon-server/api${path}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	const response = await dispatch(req, url, url.pathname);
	expect(response?.status).toBe(200);
	if (!response) throw new Error(`No handler for ${method} ${path}`);
	return response.json();
};

test("router persists a workshop module and serves its updated version", async () => {
	await loadServices();
	const definition = { widgets: {}, routeDefinition: { routeParams: [] } };
	const created = await call("/modules", "POST", {
		defaultName: "Routing test",
		initialization: { fromDefinition: { definition, metadata: {} } },
	});
	const rid = created.module.rid;
	await call(`/modules/${rid}`, "PUT", {
		definition: { ...definition, routeDefinition: { routeParams: [{ id: "query" }] } },
		metadata: {},
	});
	const latest = await call(`/modules/${rid}/versions-latest`, "POST", {});
	expect(latest.module.metadata.version).toBe("0.0.2");
	expect(latest.module.definition.routeDefinition.routeParams[0].id).toBe("query");
});
