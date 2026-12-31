import { expect, test } from "bun:test";
import type { Ctx } from "../router";
import graphqlGateway from "../services/graphql-gateway";
import interventions from "../services/interventions";

const callInterventions = async (
	method: string,
	path: string,
	payload: unknown = {},
) => {
	const url = new URL(`http://localhost${path}`);
	const ctx: Ctx = {
		path,
		url,
		method,
		req: new Request(url, { method }),
		body: async () => payload,
	};
	const res = await interventions.handle(ctx);
	expect(res).toBeDefined();
	return res as Response;
};

const callGraphql = async (
	name: string,
	variables: Record<string, unknown> = {},
) => {
	const path = "/graphql-gateway/api/bulk";
	const url = new URL(`http://localhost${path}?queries=${encodeURIComponent(name)}`);
	const payload = {
		operations: {},
		requests: [{ name, variables }],
	};
	const ctx: Ctx = {
		path,
		url,
		method: "POST",
		req: new Request(url, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(payload),
		}),
		body: async () => payload,
	};
	const res = await graphqlGateway.handle(ctx);
	expect(res).toBeDefined();
	const raw = await (res as Response).text();
	const firstLine = raw
		.split("\n")
		.find((line) => line.startsWith("data:"))
		?.slice(5);
	expect(firstLine).toBeDefined();
	const parsed = JSON.parse(firstLine as string) as {
		data: Record<string, unknown>;
		errors?: unknown[];
	};
	expect(parsed.errors).toBeUndefined();
	return parsed.data;
};

test("interventions Conjure endpoints serve operator organizations, stats, and summaries", async () => {
	const orgsRes = await callInterventions(
		"GET",
		"/interventions/api/operators/organizations",
	);
	expect(orgsRes.status).toBe(200);
	const orgs = (await orgsRes.json()) as Array<{
		rid: string;
		displayName: string;
	}>;
	expect(orgs.length).toBeGreaterThan(0);
	expect(orgs[0].rid).toContain("ri.multipass..organization.");

	const visitRes = await callInterventions(
		"GET",
		"/interventions/api/record/visit",
	);
	expect(visitRes.status).toBe(200);

	const statsRes = await callInterventions(
		"POST",
		"/interventions/api/interventions/ri.interventions.main.intervention.python-39-upgrade/compass/stats/search",
		{
			searchQuery: {
				assignees: [],
				projectRids: [],
				organizationRids: [],
			},
		},
	);
	expect(statsRes.status).toBe(200);
	const statsBody = (await statsRes.json()) as {
		stats: {
			numPendingResources: { nonIgnored: number; ignored: number };
			numCompleteResources: { nonIgnored: number; ignored: number };
		};
	};
	expect(statsBody.stats.numPendingResources.nonIgnored).toBe(1);
	expect(statsBody.stats.numCompleteResources.nonIgnored).toBe(1);

	const summaryRes = await callInterventions(
		"POST",
		"/interventions/api/operators/interventions/ri.interventions.main.intervention.python-39-upgrade/organizations-summary/v3",
		{ organizations: [orgs[0].rid] },
	);
	expect(summaryRes.status).toBe(200);
	const summaryBody = (await summaryRes.json()) as {
		organizations: Record<string, unknown>;
	};
	expect(summaryBody.organizations[orgs[0].rid]).toBeDefined();

	const resourceTypesRes = await callInterventions(
		"POST",
		`/interventions/api/operators/interventions/ri.interventions.main.intervention.python-39-upgrade/organizations-summary/v3/${encodeURIComponent(orgs[0].rid)}`,
	);
	expect(resourceTypesRes.status).toBe(200);
	const resourceTypesBody = (await resourceTypesRes.json()) as Record<
		string,
		unknown
	>;
	expect(resourceTypesBody.COMPASS).toBeDefined();

	const projectsRes = await callInterventions(
		"POST",
		`/interventions/api/operators/interventions/ri.interventions.main.intervention.python-39-upgrade/organizations-summary/v3/${encodeURIComponent(orgs[0].rid)}/COMPASS`,
	);
	expect(projectsRes.status).toBe(200);
	const projectsBody = (await projectsRes.json()) as Record<string, unknown>;
	expect(projectsBody["ri.compass.main.folder.proj-demo"]).toBeDefined();
});

test("upgrade-assistant GraphQL queries and mutations return interventions, resources, and timeline", async () => {
	const listData = await callGraphql(
		"InterventionsDataLoaderInterventionsQuery",
	);
	const interventionsList = listData.interventions as Array<{
		rid: string;
		status: string;
		impactMarkdown: string;
	}>;
	expect(interventionsList.length).toBeGreaterThanOrEqual(3);
	expect(interventionsList[0].impactMarkdown).toContain("Python 3.9");

	const operatorListData = await callGraphql("OperatorViewInterventionsQuery");
	const operatorList = operatorListData.interventions as Array<{
		rid: string;
		title: string;
	}>;
	expect(operatorList.length).toBeGreaterThanOrEqual(3);

	const keyUsersData = await callGraphql("GetInterventionKeyUsers");
	const keyUsers = keyUsersData.interventionKeyUsers as {
		administrators: unknown[];
		operators: unknown[];
	};
	expect(keyUsers.administrators.length).toBeGreaterThan(0);
	expect(keyUsers.operators.length).toBeGreaterThan(0);

	const resourcesData = await callGraphql("GetInterventionResources", {
		interventionRid: "ri.interventions.main.intervention.python-39-upgrade",
		pageSize: 100,
		includeFunctionRepository: false,
		searchQuery: {
			assigneePrincipalIds: [],
			ignored: false,
			projectRids: ["ri.compass.main.folder.proj-demo"],
			organizationRids: [],
			resourceType: "COMPASS",
			status: "PENDING",
		},
	});
	const values = (
		resourcesData.intervention as {
			resourcesV2: {
				resourcesV2: { values: Array<{ id: string; status: string }> };
			};
		}
	).resourcesV2.resourcesV2.values;
	expect(values).toHaveLength(1);
	expect(values[0].id).toBe("ri.foundry.main.dataset.flights");

	const timelineData = await callGraphql("GetInterventionResourceTimeline", {
		interventionRid: "ri.interventions.main.intervention.python-39-upgrade",
		id: "ri.foundry.main.dataset.flights",
	});
	const resourceNode = timelineData.interventionResource as {
		registeredAt: string;
		timeline: { entries: unknown[] };
	};
	expect(resourceNode.registeredAt).toBeTruthy();
	expect(resourceNode.timeline.entries.length).toBeGreaterThan(0);

	const ignoreData = await callGraphql("SetResourceIgnored", {
		rid: "ri.interventions.main.intervention.python-39-upgrade",
		idsToIgnore: ["ri.foundry.main.dataset.flights"],
		idsToUnignore: [],
	});
	const ignoredList = ignoreData.ignoreOrUnignoreInterventionResources as Array<{
		id: string;
		ignored: { time: string } | null;
	}>;
	expect(ignoredList[0].ignored).not.toBeNull();

	const unignoreData = await callGraphql("SetResourceIgnored", {
		rid: "ri.interventions.main.intervention.python-39-upgrade",
		idsToIgnore: [],
		idsToUnignore: ["ri.foundry.main.dataset.flights"],
	});
	const unignoredList =
		unignoreData.ignoreOrUnignoreInterventionResources as Array<{
			id: string;
			ignored: { time: string } | null;
		}>;
	expect(unignoredList[0].ignored).toBeNull();

	const statusData = await callGraphql("SetResourceStatus", {
		rid: "ri.interventions.main.intervention.legacy-egress-tls",
		idsToSetComplete: ["ri.foundry.main.dataset.flights:master"],
		idsToSetPending: [],
	});
	const completedResources =
		statusData.setStatusForInterventionResources as Array<{
			id: string;
			status: string;
		}>;
	expect(completedResources[0].status).toBe("COMPLETE");

	const pendingData = await callGraphql("SetResourceStatus", {
		rid: "ri.interventions.main.intervention.legacy-egress-tls",
		idsToSetComplete: [],
		idsToSetPending: ["ri.foundry.main.dataset.flights:master"],
	});
	const pendingResources =
		pendingData.setStatusForInterventionResources as Array<{
			id: string;
			status: string;
		}>;
	expect(pendingResources[0].status).toBe("PENDING");
});
