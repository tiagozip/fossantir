import { expect, test } from "bun:test";
import { kvSet } from "../db";
import { dispatch, loadServices } from "../router";
import { reloadInterventionState } from "../services/interventions";

const call = async (method: string, path: string, body?: unknown) => {
	const url = new URL(`http://localhost/interventions/api${path}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	const response = await dispatch(req, url, url.pathname);
	expect(response).toBeDefined();
	return response as Response;
};

test("router serves intervention management and nested resource routes from shared state", async () => {
	await loadServices();
	const original = structuredClone(await reloadInterventionState());
	const item = original.interventions[0];
	const rid = encodeURIComponent(item.rid);
	try {
		const set = await call("POST", `/interventions/${rid}/viewers`, { viewers: ["routing-viewer"] });
		expect(set.status).toBe(204);
		const viewers = await call("GET", `/interventions/${rid}/viewers`);
		expect(viewers.status).toBe(200);
		expect(await viewers.json()).toEqual(["routing-viewer"]);
		const summary = await call("GET", `/interventions/v2/by-key/${encodeURIComponent(item.key)}`);
		expect(summary.status).toBe(200);
		expect((await summary.json()).rid).toBe(item.rid);
		const stats = await call("POST", `/interventions/${rid}/stats/search`, {});
		expect(stats.status).toBe(200);
		expect((await stats.json()).stats.numPendingResources.nonIgnored).toBeGreaterThan(0);
	} finally {
		await kvSet("interventions", "state", original);
		await reloadInterventionState();
	}
}, 60000);
