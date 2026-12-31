import { expect, test } from "bun:test";
import { createWalkthroughEntry } from "../lib/walkthrough-store";
import gateway from "../services/graphql-gateway";

const request = async (path: string, body: unknown) => {
	const response = await gateway.handle({
		path,
		method: "POST",
		headers: new Headers({ "Content-Type": "application/json", "Cookie": "FOUN_BSS=test" }),
		body: async () => body,
		text: async () => JSON.stringify(body),
		url: new URL(`http://localhost${path}`),
	} as never);
	if (!response) throw new Error(`gateway did not handle ${path}`);
	return response;
};

test("agent-manager graphql queries load successfully", async () => {
	const url = "/graphql-gateway/api/bulk";

	const response = await request(url, {
		requests: [
			{
				hash: "c8954f30e15bcf0a960c7b4b8a22fddba0f5043ccc1fca071ab2564fded575e7",
				name: "AllAgentsTableQuery",
				variables: {
					pageSize: 30,
					types: ["AGENT_DEFINITION"],
					sort: { field: "LAST_MODIFIED", direction: "DESCENDING" },
				},
			},
			{
				hash: "4062c97c80d71399c7174101612c7291207ca4ac87a8ed6e166d6d04cbcabaa3",
				name: "CreatedByFilterPrincipalQuery",
				variables: { id: "test", _idIsMissing: false },
			},
			{
				hash: "da8aa63ddc0d9d8f3ee2294adc941685d71aaf6b831844df239439927351a8ec",
				name: "SelectWalkthroughsForAppQuery",
				variables: { appRid: "ri.workspace..application.agent-manager-app" },
			},
		],
	});

	expect(response.status).toBe(200);
	const text = await response.text();
	expect(text).toContain("searchResourcesV2");
	expect(text).toContain("me");
	expect(text).toContain("workspaceApplication");
});

test("persisted walkthrough queries return the stored walkthrough and metric status", async () => {
	const resourceRid = "ri.foundry.main.dataset.flights";
	const { rid } = createWalkthroughEntry({
		definition: {
			name: { en: "Explore the flights dataset" },
			linkedAssets: [
				{ type: "app", app: { appId: "aip-assist-tutorials-app" } },
				{ type: "rid", rid: { rid: resourceRid } },
			],
		},
	});
	const response = await request("/graphql-gateway/api/bulk", {
		requests: [
			{
				hash: "da8aa63ddc0d9d8f3ee2294adc941685d71aaf6b831844df239439927351a8ec",
				name: "SelectWalkthroughsForAppQuery",
				variables: { appRid: "ri.workspace..application.aip-assist-tutorials-app" },
			},
			{
				hash: "da8aa63ddc0d9d8f3ee2294adc941685d71aaf6b831844df239439927351a8ec",
				name: "WalkthroughsForResourceQuery",
				variables: { resourceRid },
			},
		],
	});
	expect(response.status).toBe(200);
	const events = (await response.text())
		.split("\n")
		.filter((line) => line.startsWith("data:"))
		.map((line) => JSON.parse(line.slice(5)));
	for (const field of ["workspaceApplication", "resourceMetadata"]) {
		const result = events.find((event) => event.data?.[field]);
		expect(result?.errors).toBeUndefined();
		const row = result?.data[field].aipAssistWalkthroughs.find(
			(entry: { rid: string }) => entry.rid === rid,
		);
		expect(row).toMatchObject({
			rid,
			userMetric: { status: { __typename: "AipAssistWalkthroughNotStarted" } },
		});
	}
});
