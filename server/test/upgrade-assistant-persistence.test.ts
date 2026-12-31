import { expect, test, beforeAll } from "bun:test";
import { kvSet, migrate, pg } from "../db";
import {
	reloadInterventionState,
	saveInterventionState,
} from "../services/interventions";
import interventions from "../services/interventions";

const callInterventions = async (
	method: string,
	path: string,
	payload: unknown = {},
) => {
	const url = new URL(`http://localhost${path}`);
	const response = await interventions.handle({
		path,
		url,
		method,
		req: new Request(url, { method }),
		body: async () => payload,
	});
	expect(response).toBeDefined();
	return response as Response;
};

const getPersistedState = async () =>
	(
		await pg`select value from kv where namespace = 'interventions' and key = 'state'`
	)[0]?.value as { interventions: Array<{ rid: string; resources: Array<any> }> };

beforeAll(async () => {
	await migrate();
	await pg`delete from kv where namespace = 'interventions' and key = 'state'`;
	await pg`truncate table stemma_pull_requests cascade`;
	await reloadInterventionState();
	await saveInterventionState();
});

test("intervention resource mutations persist and reload from kv", async () => {
	const interventionRid = "ri.interventions.main.intervention.python-39-upgrade";
	const resourceId = "ri.foundry.main.dataset.flights";

	const statusResponse = await callInterventions(
		"PUT",
		`/interventions/api/interventions/${interventionRid}/resources/status`,
		{ resourceIdsToSetComplete: [resourceId] },
	);
	expect(statusResponse.status).toBe(200);

	const ignoredResponse = await callInterventions(
		"PUT",
		`/interventions/api/interventions/${interventionRid}/compass/resources/ignored`,
		{ idsToIgnore: [resourceId] },
	);
	expect(ignoredResponse.status).toBe(200);

	const persisted = await getPersistedState();
	const persistedResource = persisted.interventions
		.find((item) => item.rid === interventionRid)
		?.resources.find((item) => item.id === resourceId);
	expect(persistedResource?.status).toBe("COMPLETE");
	expect(persistedResource?.ignored).not.toBeNull();
	expect(
		persistedResource?.timeline.some(
			(item: { kind: string }) => item.kind === "InterventionIgnoredUpdate",
		),
	).toBe(true);

	await kvSet("interventions", "state", persisted);
	await reloadInterventionState();
	const statsResponse = await callInterventions(
		"POST",
		`/interventions/api/interventions/${interventionRid}/compass/stats/search`,
		{ searchQuery: { projectRids: [], organizationRids: [] } },
	);
	const stats = await statsResponse.json();
	expect(stats.stats.numCompleteResources.ignored).toBe(1);
});

test("upgrade service creates and reuses a Stemma pull request", async () => {
	const repositoryRid = "ri.stemma.main.repository.demo-transforms";
	const upgradeResponse = await callInterventions(
		"POST",
		`/interventions/api/upgrade/repos/${repositoryRid}`,
		{
			autoMerge: false,
			templateTokens: { interventionKey: "transforms-python:python-39-upgrade" },
		},
	);
	const upgrade = await upgradeResponse.json();
	expect(upgrade.status).toBe("PULL_REQUEST_SUBMITTED");
	expect(upgrade.pullRequest).toStartWith("ri.stemma.main.pull-request.");

	const rows = await pg`select * from stemma_pull_requests where rid = ${upgrade.pullRequest}`;
	expect(rows).toHaveLength(1);
	expect(rows[0].base_repository_rid).toBe(repositoryRid);
	expect(rows[0].head_commitish).toStartWith("refs/heads/upgrade-assistant/");

	const branchRows = await pg`select * from code_refs where repo_rid = ${repositoryRid} and kind = 'branch' and name = ${String(rows[0].head_commitish).replace("refs/heads/", "")}`;
	expect(branchRows).toHaveLength(1);

	const lookupResponse = await callInterventions(
		"GET",
		`/interventions/api/upgrade/repos/${repositoryRid}/latest-upgrade-pr/${encodeURIComponent("transforms-python:python-39-upgrade")}`,
	);
	const lookup = await lookupResponse.json();
	expect(lookup.pullRequest.rid).toBe(upgrade.pullRequest);
	expect(lookup.pullRequest.mergeStatus).toBe("MERGEABLE");

	const secondResponse = await callInterventions(
		"POST",
		`/interventions/api/upgrade/repos/${repositoryRid}`,
		{
			autoMerge: false,
			templateTokens: { interventionKey: "transforms-python:python-39-upgrade" },
		},
	);
	const second = await secondResponse.json();
	expect(second.pullRequest).toBe(upgrade.pullRequest);
});
