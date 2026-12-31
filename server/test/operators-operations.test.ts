import { expect, test } from "bun:test";
import { org } from "../lib/store";
import interventions from "../services/interventions";
import operators from "../services/operators";

const rid = "ri.interventions.main.intervention.python-39-upgrade";
const call = async (method: string, path: string, input: unknown = {}) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const response = await operators.handle({
		method,
		path: url.pathname,
		url,
		req: new Request(url, { method }),
		body: async () => input,
	});
	expect(response?.status).toBe(200);
	if (!response) throw new Error("operators did not handle request");
	return response;
};

const status = (input: unknown) => {
	const url = new URL(`http://localhost/interventions/api/interventions/${rid}/resources/status`);
	return interventions.handle({ method: "PUT", path: url.pathname, url, req: new Request(url, { method: "PUT" }), body: async () => input });
};

test("operator organization summaries track persisted intervention resource status", async () => {
	const organizations = await (await call("GET", "/operators/organizations")).json();
	expect(organizations).toContainEqual({ rid: org.rid, displayName: org.name });
	for (const path of [
		`/operators/interventions/${rid}/organizations-summary`,
		`/operators/interventions/${rid}/organizations-summary/v2`,
		`/operators/interventions/${rid}/organizations-summary/v3`,
	]) {
		const summary = await (await call("POST", path, { organizations: [org.rid] })).json();
		expect(summary.organizations[org.rid].numPendingResources.nonIgnored).toBeGreaterThan(0);
		const other = await (await call("POST", path, { organizations: ["nonexistent"] })).json();
		expect(other.organizations.nonexistent.numPendingResources.nonIgnored).toBe(0);
	}
	const types = await (await call("POST", `/operators/interventions/${rid}/organizations-summary/v3/${org.rid}`)).json();
	expect(types.COMPASS.numPendingResources.nonIgnored).toBeGreaterThan(0);
	const projects = await (await call("POST", `/operators/interventions/${rid}/organizations-summary/v3/${org.rid}/COMPASS`)).json();
	expect(projects["ri.compass.main.folder.proj-demo"]).toBeDefined();
	const csv = await (await call("POST", `/operators/interventions/${rid}/organizations-summary/export`, { organizations: [org.rid] })).text();
	expect(csv).toContain("ri.foundry.main.dataset.flights");
	const empty = await (await call("POST", `/operators/interventions/${rid}/organizations-summary/export`, { organizations: ["nonexistent"] })).text();
	expect(empty).not.toContain("ri.foundry.main.dataset.flights");
	await status({ resourceIdsToSetComplete: ["ri.foundry.main.dataset.flights"] });
	const updated = await (await call("POST", `/operators/interventions/${rid}/organizations-summary/v3`, { organizations: [org.rid] })).json();
	expect(updated.organizations[org.rid].numPendingResources.nonIgnored).toBe(0);
	await status({ resourceIdsToSetPending: ["ri.foundry.main.dataset.flights"] });
});
