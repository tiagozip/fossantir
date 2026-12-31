import { expect, test } from "bun:test";
import { byRid } from "../lib/store";
import { WELCOME_WALKTHROUGH_RID } from "../lib/walkthrough-store";
import aipAssist from "../services/aip-assist";
import gateway from "../services/graphql-gateway";

const call = async (method: string, path: string, value: unknown = {}) => {
	const fullPath = path.startsWith("/aip-assist/api") ? path : `/aip-assist/api${path}`;
	const url = new URL(`http://localhost${fullPath}`);
	const response = await aipAssist.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => value,
	});
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};

const graphql = async (
	query: string,
	variables: unknown = {},
	hash = "op",
	name?: string,
) => {
	const url = new URL("http://localhost/graphql-gateway/api/bulk");
	const response = await gateway.handle({
		url,
		path: url.pathname,
		method: "POST",
		req: new Request(url, { method: "POST" }),
		body: async () => ({
			operations: query ? { [hash]: query } : {},
			requests: [{ hash, ...(name ? { name } : {}), variables }],
		}),
	});
	if (!response) throw new Error("gateway did not handle the batch");
	return JSON.parse((await response.text()).trim().slice(5)).data;
};

test("seeded welcome walkthrough is returned by REST endpoints", async () => {
	const def = await (
		await call(
			"GET",
			`/walkthroughs/${encodeURIComponent(WELCOME_WALKTHROUGH_RID)}`,
		)
	).json();
	expect(def.name.en).toBe("Welcome to fossantir");
	expect(def.settings.published).toBe(true);
	expect(def.steps.length).toBeGreaterThanOrEqual(2);

	const meta = await (
		await call(
			"GET",
			`/walkthroughs/${encodeURIComponent(WELCOME_WALKTHROUGH_RID)}/metadata`,
		)
	).json();
	expect(meta.name.en).toBe("Welcome to fossantir");
	expect(meta.linkedAssets.length).toBeGreaterThan(0);

	const byApp = await (
		await call("GET", "/walkthroughs/application/aip-assist-tutorials-app")
	).json();
	expect(byApp.results[WELCOME_WALKTHROUGH_RID]).toBeDefined();

	const byRes = await (
		await call(
			"GET",
			`/walkthroughs/resource/${encodeURIComponent("ri.foundry.main.dataset.flights")}`,
		)
	).json();
	expect(byRes.results[WELCOME_WALKTHROUGH_RID]).toBeDefined();
});

test("walkthroughs can be created, updated, and queried in bulk", async () => {
	const created = await (
		await call("POST", "/aip-assist/api/walkthroughs", {
			resource: {
				name: "Pipeline Onboarding",
				parentRid:
					"ri.compass.main.folder.a1b2c3d4-0000-0000-0000-000000000002",
			},
			definition: {
				name: { en: "Pipeline Onboarding" },
				description: { en: "Guide to data pipelines" },
				linkedAssets: [{ type: "app", app: { appId: "builder" } }],
				settings: {
					defaultLocale: "en",
					published: false,
				},
				steps: [
					{
						id: "step-1",
						name: { en: "Open Pipeline Builder" },
						description: { en: "Inspect the pipeline graph." },
						linkedAssets: [{ type: "app", app: { appId: "builder" } }],
					},
				],
				icon: {
					type: "blueprint",
					blueprint: { color: "#2D72D2", locator: "learning" },
				},
			},
		})
	).json();

	expect(created.rid).toStartWith("ri.aip-assist.main.walkthrough.");
	expect(byRid(created.rid)?.type).toBe("aip-assist-walkthrough");
	expect(byRid(created.rid)?.name).toBe("Pipeline Onboarding");

	const definitionResponse = await call("GET", `/walkthroughs/${encodeURIComponent(created.rid)}`);
	expect(definitionResponse.status).toBe(200);
	const definition = await definitionResponse.json();
	expect(definition.steps[0].id).toBe("step-1");
	expect(definition.description.en).toBe("Guide to data pipelines");
	const metadataResponse = await call("GET", `/walkthroughs/${encodeURIComponent(created.rid)}/metadata`);
	expect(metadataResponse.status).toBe(200);
	const metadata = await metadataResponse.json();
	expect(metadata.name.en).toBe("Pipeline Onboarding");
	expect(metadata.linkedAssets[0].app.appId).toBe("builder");
	expect((await call("GET", "/walkthroughs/ri.aip-assist.main.walkthrough.missing")).status).toBe(404);

	const updatedRes = await call(
		"PUT",
		`/walkthroughs/${encodeURIComponent(created.rid)}`,
		{
			definition: {
				name: { en: "Pipeline Onboarding v2" },
				description: { en: "Updated description" },
				linkedAssets: [{ type: "app", app: { appId: "builder" } }],
				settings: {
					defaultLocale: "en",
					published: true,
					complianceSettings: {},
				},
				steps: [
					{
						id: "step-1",
						name: { en: "Open Pipeline Builder" },
						description: { en: "Inspect the pipeline graph." },
						linkedAssets: [{ type: "app", app: { appId: "builder" } }],
					},
				],
				icon: {
					type: "blueprint",
					blueprint: { color: "#2D72D2", locator: "learning" },
				},
			},
		},
	);
	expect(updatedRes.status).toBe(200);
	expect(byRid(created.rid)?.name).toBe("Pipeline Onboarding v2");

	const refreshed = await (await call("GET", `/walkthroughs/${created.rid}`)).json();
	expect(refreshed.name.en).toBe("Pipeline Onboarding v2");
	const refreshedMetadata = await (await call("GET", `/walkthroughs/${created.rid}/metadata`)).json();
	expect(refreshedMetadata.description.en).toBe("Updated description");
	const bulkResponse = await call("POST", "/walkthroughs/bulk-metadata", {
		walkthroughRids: [WELCOME_WALKTHROUGH_RID, created.rid, "missing"],
	});
	expect(bulkResponse.status).toBe(200);
	const bulk = await bulkResponse.json();
	expect(bulk.results[created.rid].name.en).toBe("Pipeline Onboarding v2");
	expect(bulk.results[created.rid].settings.published).toBe(true);
	expect(bulk.results[WELCOME_WALKTHROUGH_RID].name.en).toBe("Welcome to fossantir");
	expect(bulk.results.missing).toBeUndefined();
});

test("GraphQL SplashTableQuery, metrics mutations, and editor metrics queries resolve walkthrough data", async () => {
	const splash = await graphql(
		"",
		{
			filter: {
				types: ["AIP_ASSIST_WALKTHROUGH"],
				trashedStatus: ["NOT_TRASHED"],
			},
		},
		"6b27d2709d1bcab4f77d7ac48c2f625f9faf1e08cbb9b49c5839b08f338f2b9e",
		"SplashTableQuery",
	);
	const results = splash.searchResourcesV2.results as Array<{
		resource: {
			rid: string;
			openUrl: string;
			resource: {
				__typename: string;
				rid: string;
				published: boolean;
				name: Array<{ locale: string; value: string }>;
			};
		};
	}>;
	const welcome = results.find(
		(r) => r.resource.rid === WELCOME_WALKTHROUGH_RID,
	);
	expect(welcome).toBeDefined();
	expect(welcome?.resource.openUrl).toBe(
		`/workspace/walkthroughs/edit/${WELCOME_WALKTHROUGH_RID}`,
	);
	expect(welcome?.resource.resource.__typename).toBe("AipAssistWalkthrough");
	expect(welcome?.resource.resource.published).toBe(true);
	expect(welcome?.resource.resource.name[0]?.value).toBe(
		"Welcome to fossantir",
	);

	await graphql(
		`mutation UpdateWalkthroughMetric($request: AipAssistWalkthroughMetricUpdate!) {
			updateAipAssistWalkthroughMetric(request: $request) {
				_id
			}
		}`,
		{
			request: {
				walkthroughRid: WELCOME_WALKTHROUGH_RID,
				status: {
					inProgress: { currentStepId: "step-explore-flights" },
				},
				hasAcknowledgedMetricsCompliance: true,
			},
		},
	);

	await graphql(
		`mutation UpdateWalkthroughMetric($request: AipAssistWalkthroughMetricUpdate!) {
			updateAipAssistWalkthroughMetric(request: $request) {
				_id
			}
		}`,
		{
			request: {
				walkthroughRid: WELCOME_WALKTHROUGH_RID,
				status: {
					completed: { completedTime: "2026-11-22T12:00:00.000Z" },
				},
				hasAcknowledgedMetricsCompliance: true,
			},
		},
	);

	const metricsData = await graphql(
		`query WalkthroughMetricsContainerQuery($rid: RID!) {
			resourceMetadata(rid: $rid) {
				resource {
					... on AipAssistWalkthrough {
						aggregatedMetrics {
							statuses {
								status
								count
							}
						}
						userMetrics(pageSize: 25) {
							results {
								user {
									id
									username
								}
								lastInteraction
								startedTime
								hasAcknowledgedMetricsCompliance
								status {
									__typename
									... on AipAssistWalkthroughCompleted {
										completedTime
									}
								}
							}
						}
					}
				}
			}
		}`,
		{ rid: WELCOME_WALKTHROUGH_RID },
	);

	const walkthroughNode = metricsData.resourceMetadata.resource;
	const completedMetric = walkthroughNode.aggregatedMetrics.statuses.find(
		(s: { status: string; count: number }) => s.status === "COMPLETED",
	);
	expect(completedMetric?.count).toBe(1);
	expect(walkthroughNode.userMetrics.results).toHaveLength(1);
	expect(walkthroughNode.userMetrics.results[0].status.__typename).toBe(
		"AipAssistWalkthroughCompleted",
	);
});
