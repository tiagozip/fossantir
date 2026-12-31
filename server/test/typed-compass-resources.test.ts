import { afterAll, beforeAll, expect, test } from "bun:test";
import { kvSet } from "../db";
import { reloadInterventionState, typedCompassResources } from "../services/interventions";

const interventionRid = `ri.interventions.main.intervention.${crypto.randomUUID()}`;
const flights = "ri.foundry.main.dataset.flights";
const airports = "ri.foundry.main.dataset.airports";
const carriers = "ri.aip-agents.main.skill.flights-ops-briefing";
const project = "ri.compass.main.folder.proj-demo";
const namespace = "ri.compass.main.folder.home";

const call = (method: string, suffix: string, payload?: unknown) => {
	const path = `/ai-fde/api${suffix.replace("{interventionRid}", interventionRid)}`;
	const url = new URL(`http://localhost${path}`);
	return typedCompassResources.handle({
		path, url, method, req: new Request(url, { method }), body: async () => payload,
	}) as Promise<Response>;
};

beforeAll(async () => {
	const state = await reloadInterventionState();
	const template = state.interventions[0];
	await kvSet("interventions", "state", { ...state, interventions: [...state.interventions, { ...template, rid: interventionRid, resources: [] }] });
});
afterAll(async () => {
	const state = await reloadInterventionState();
	await kvSet("interventions", "state", { ...state, interventions: state.interventions.filter(({ rid }) => rid !== interventionRid) });
	await reloadInterventionState();
});

test("TypedCompassResourcesService manages persisted Compass intervention entries, listings, assignments, and stats", async () => {
	expect((await call("PUT", "/interventions/{interventionRid}/compass/resources", { compassRid: carriers, status: "PENDING", assigneeIds: ["user-ops"] })).status).toBe(204);
	expect((await call("PUT", "/interventions/{interventionRid}/compass/resources/batch", {
		entries: [
			{ compassRid: flights, status: "COMPLETE", assigneeIds: ["user-lead"] },
			{ compassRid: airports, status: "PENDING", assigneeIds: ["user-ops"] },
		],
	})).status).toBe(204);

	const got = await (await call("GET", `/interventions/{interventionRid}/compass/resources/${flights}`)).json();
	expect(got).toMatchObject({ compassRid: flights, status: "COMPLETE", assigneeIds: ["user-lead"], projectRid: project });

	const batch = await (await call("POST", "/interventions/{interventionRid}/compass/resources", { compassRids: [flights, carriers, "ri.foundry.main.dataset.missing"] })).json();
	expect(Object.keys(batch).sort()).toEqual([carriers, flights].sort());

	const namespaces = await (await call("POST", "/interventions/{interventionRid}/compass/namespaces", { pageSize: 10 })).json();
	expect(namespaces.values).toEqual([{ rid: namespace, name: "Home" }]);

	const projects = await (await call("POST", `/interventions/{interventionRid}/compass/namespaces/${namespace}/projects`, { pageSize: 10 })).json();
	expect(projects.values).toEqual([{ rid: project, name: "Demo Project" }]);

	const projectFiles = await (await call("POST", `/interventions/{interventionRid}/compass/projects/${project}/files`, { status: "PENDING" })).json();
	expect(projectFiles.values.map((entry: { compassRid: string }) => entry.compassRid).sort()).toEqual([airports, carriers].sort());

	const idsPage = await (await call("POST", "/interventions/{interventionRid}/compass/paged/resourceIdentifiers", { pageSize: 2 })).json();
	expect(idsPage.values).toHaveLength(2);
	expect(idsPage.nextPageToken).toBe("2");

	const v1 = await (await call("POST", "/interventions/{interventionRid}/compass/paged/resources", { pageToken: idsPage.nextPageToken, pageSize: 2 })).json();
	expect(v1.values).toHaveLength(1);
	expect(v1.nextPageToken).toBeNull();

	expect((await call("PUT", `/interventions/{interventionRid}/compass/resources/reassign/${carriers}`, { assignees: ["user-reassigned"] })).status).toBe(200);
	expect((await call("PUT", "/interventions/{interventionRid}/compass/resources/bulkReassign", { compassRids: [flights, airports], assignees: ["user-bulk"] })).status).toBe(200);

	const v2 = await (await call("POST", "/interventions/{interventionRid}/compass/paged/v2/resources", { assignees: ["user-bulk"] })).json();
	expect(v2.values.map((entry: { compassRid: string }) => entry.compassRid).sort()).toEqual([airports, flights].sort());

	const v3 = await (await call("POST", "/interventions/{interventionRid}/compass/paged/v3/resources", { assignees: ["user-reassigned"] })).json();
	expect(v3.values.map((entry: { compassRid: string }) => entry.compassRid)).toEqual([carriers]);

	expect((await (await call("POST", "/interventions/{interventionRid}/compass/stats-v2/calculate", {})).json()).stats).toEqual({
		numPendingResources: { nonIgnored: 2, ignored: 0 },
		numCompleteResources: { nonIgnored: 1, ignored: 0 },
	});
	expect((await (await call("POST", "/interventions/{interventionRid}/compass/stats/search", { status: "COMPLETE" })).json()).stats).toEqual({
		numPendingResources: { nonIgnored: 0, ignored: 0 },
		numCompleteResources: { nonIgnored: 1, ignored: 0 },
	});

	expect((await call("DELETE", `/interventions/{interventionRid}/compass/resources/${carriers}`)).status).toBe(204);
	expect((await call("GET", `/interventions/{interventionRid}/compass/resources/${carriers}`)).status).toBe(404);
	expect((await (await call("POST", "/interventions/{interventionRid}/compass/stats/v2/calculate", {})).json()).stats).toEqual({
		numPendingResources: { nonIgnored: 1, ignored: 0 },
		numCompleteResources: { nonIgnored: 1, ignored: 0 },
	});
});
