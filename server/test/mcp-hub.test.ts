import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import codeLocalDevAccess from "../services/code-local-dev-access";
import controlPanel from "../services/control-panel";
import graphqlGateway from "../services/graphql-gateway";
import languageModelService from "../services/language-model-service";

const gql = async (
	operationName: string,
	variables: Record<string, unknown> = {},
	queryHash?: string,
) => {
	const url = new URL("http://localhost/graphql-gateway/api/bulk");
	const payload = {
		requests: [
			{
				hash: queryHash,
				name: operationName,
				variables,
			},
		],
	};
	const response = await graphqlGateway.handle({
		req: new Request(url, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(payload),
		}),
		url,
		path: url.pathname,
		method: "POST",
		body: async () => payload,
	});
	if (!response) throw new Error(`Unhandled GraphQL ${operationName}`);
	const text = await response.text();
	const line = text
		.split("\n")
		.find((l) => l.startsWith("data:"))
		?.slice(5);
	const parsed = JSON.parse(line ?? "{}") as {
		data: Record<string, unknown>;
		errors?: unknown[];
	};
	expect(parsed.errors).toBeUndefined();
	return parsed.data ?? {};
};

test("mcp-hub-app shell defines applicationRoutes and feature flags", () => {
	const shell = readFileSync(
		join(import.meta.dir, "..", "shells", "mcp-hub-app.html"),
		"utf8",
	);
	const match = shell.match(
		/name="x-workspace-page-environment-data" content="([^"]*)"/,
	);
	const env = JSON.parse(
		(match?.[1] ?? "{}")
			.replaceAll("&quot;", '"')
			.replaceAll("&#39;", "'")
			.replaceAll("&amp;", "&"),
	);
	expect(env.applicationRoutes?.["mcp-hub-app"]).toBe("/workspace/mcp-hub-app");
	expect(env.enabledFeatureFlags).toEqual(
		expect.arrayContaining([
			"8a454ed9-c978-4f4a-b106-1018b91c6df2",
			"d4053cf0-7331-4915-98b1-92c2861cf5c8",
			"77e5b49b-7094-41cf-9a25-88cf43433b3f",
			"233b5b1a-7873-4e68-852e-7ae6545377e1",
		]),
	);
	expect(env.endpoints?.stemmaGit).toMatch(/^https:\/\//);
});

test("mcp-hub-app REST endpoints return Palantir MCP settings, ITAR status, and LMS models", async () => {
	const getUrl = new URL(
		"http://localhost/code/api/local-dev-access/palantir-mcp/v2",
	);
	const initialRes = await codeLocalDevAccess.handle({
		req: new Request(getUrl, { method: "GET" }),
		url: getUrl,
		path: getUrl.pathname,
		method: "GET",
		body: async () => ({}),
	});
	expect(initialRes?.status).toBe(200);
	const initialBody = (await initialRes?.json()) as { type: string };
	expect(initialBody.type).toBe("allowed");

	const itarUrl = new URL(
		"http://localhost/control-panel/api/environment/is-itar",
	);
	const itarRes = await controlPanel.handle({
		req: new Request(itarUrl, { method: "GET" }),
		url: itarUrl,
		path: itarUrl.pathname,
		method: "GET",
		body: async () => ({}),
	});
	expect(itarRes?.status).toBe(200);
	expect(await itarRes?.json()).toEqual({ isItar: false });

	const modelsUrl = new URL(
		"http://localhost/language-model-service/api/model-management/models",
	);
	const modelsRes = await languageModelService.handle({
		req: new Request(modelsUrl, { method: "POST" }),
		url: modelsUrl,
		path: modelsUrl.pathname,
		method: "POST",
		body: async () => ({ filter: {} }),
	});
	expect(modelsRes?.status).toBe(200);
	const modelsBody = (await modelsRes?.json()) as { models: unknown[] };
	expect(modelsBody.models.length).toBeGreaterThan(0);
});

test("mcp-hub-app GraphQL queries and mutations manage Ontology MCP servers and Codex plugins", async () => {
	const overview = await gql(
		"OverviewPageQuery",
		{},
		"092f4fe0ee8102508905c24eba45184473c63e281767de7ca93989101abac977",
	);
	const me = overview.me as {
		isAipEnabled: boolean;
		enabledModelFamilies: string[];
	};
	expect(me.isAipEnabled).toBe(true);
	expect(me.enabledModelFamilies).toContain("ANTHROPIC");

	const registered = await gql(
		"McpServerRegistrationsQuery",
		{},
		"cf7d91a245165b7eb7bd893fadf8b54daf1dd6bac3c8586fc3e6b09e755d3f45",
	);
	const servers = (
		registered.mcpServers as {
			values: Array<{
				rid: string;
				metadata: { name: string };
				backingResourceReference: { __typename: string };
			}>;
		}
	).values;
	expect(servers.length).toBeGreaterThanOrEqual(2);
	expect(
		servers.some(
			(s) => s.rid === "ri.mcp.main.ontology-mcp.flight-ops-mcp",
		),
	).toBe(true);

	const legacy = await gql(
		"LegacyMcpContentQuery",
		{ branch: { branchId: "master" } },
		"270bc87f2daae8e8263c2abb6b5fea0d4dd08b9cfee26f0396a445a6eda412fe",
	);
	const apps = (
		legacy.searchThirdPartyApplications as {
			values: Array<{ rid: string; metadata: { name: string } }>;
		}
	).values;
	expect(apps.length).toBeGreaterThanOrEqual(3);

	const regDetail = await gql(
		"McpRegistrationDetailPageQuery",
		{
			rid: "ri.mcp.main.ontology-mcp.flight-ops-mcp",
			branch: { branchId: "master" },
			mcpRuntimeBranch: { branchId: "master" },
		},
		"7b7ec59872a292a4edc1d190d281a8885297f0c74bfe898dfb6fe923ecd2855b",
	);
	const registration = regDetail.mcpServerRegistration as {
		rid: string;
		description: string;
		backingResourceReference: {
			__typename: string;
			application: { rid: string };
		};
	};
	expect(registration.rid).toBe("ri.mcp.main.ontology-mcp.flight-ops-mcp");
	expect(registration.backingResourceReference.__typename).toBe(
		"McpThirdPartyApplicationReference",
	);
	expect(registration.backingResourceReference.application.rid).toBe(
		"ri.third-party-applications.main.application.ontology-mcp-app",
	);

	const toolsData = await gql(
		"McpToolsPanelQuery",
		{
			rid: "ri.third-party-applications.main.application.ontology-mcp-app",
			loadStemmaDataScope: false,
		},
		"928080e1a120fcad921609bc8791276ac2127f7ebbc7836b3b2dbbd638f4923e",
	);
	const mcpServer = toolsData.mcpServer as {
		tools: Array<{ name: string; category: string }>;
	};
	expect(mcpServer.tools.length).toBeGreaterThanOrEqual(9);
	expect(
		mcpServer.tools.some((t) => t.name === "reroute-delayed-flight"),
	).toBe(true);

	const updatedReg = await gql(
		"UpdateMcpRegistrationDescription",
		{
			mcpServerRid: "ri.mcp.main.ontology-mcp.flight-ops-mcp",
			instructions: "Updated instructions for Flight Ops Ontology MCP.",
		},
		"97a848c6b8c814d57f927441c609bf9b13f56b822ff2e9fe97b1aee2b148d186",
	);
	expect(
		(updatedReg.updateMcpServerRegistration as { description: string })
			.description,
	).toBe("Updated instructions for Flight Ops Ontology MCP.");

	const created = await gql(
		"CreateOntologyMcp",
		{
			applicationRid:
				"ri.third-party-applications.main.application.ops-copilot-app",
			parentProjectRid: "ri.compass.main.folder.proj-demo",
			name: "Test Created Ontology MCP",
		},
		"5897b34430c3de06442492161f4aa14786ac68102b22b4aff4c084374d07ecc8",
	);
	const createdRid = (created.createMcpServer as { rid: string }).rid;
	expect(createdRid).toStartWith("ri.mcp.main.ontology-mcp.");

	const checkByBacking = await gql(
		"CheckOntologyMcpRegistration",
		{
			applicationRid:
				"ri.third-party-applications.main.application.ops-copilot-app",
		},
		"5897b34430c3de06442492161f4aa14786ac68102b22b4aff4c084374d07ecc8",
	);
	expect(
		(
			checkByBacking.mcpServerRegistrationByBackingResource as {
				rid: string;
			}
		).rid,
	).toBe(createdRid);

	const pluginVersion = await gql(
		"CodexPluginVersionQuery",
		{
			repositoryRid: "ri.stemma.main.repository.repo-airline",
			tagName: "refs/tags/v0.1.0",
			canViewCiBuilds: true,
		},
		"9384bed9839a49b02699662a3f88ab92f2e359797549ce67c2529fcdd25b72a0",
	);
	const refV2 = (
		pluginVersion.stemmaRepository as {
			refV2: {
				__typename: string;
				name: string;
				commit: {
					pluginManifest: { contents: string };
					mcpConfig: { contents: string };
					marketplace: { contents: string };
				};
				ciBuilds: { values: Array<{ status: string }> };
			};
		}
	).refV2;
	expect(refV2.__typename).toBe("GitTag");
	expect(refV2.name).toBe("refs/tags/v0.1.0");
	expect(refV2.ciBuilds.values[0]?.status).toBe("SUCCEEDED");
	const manifest = JSON.parse(
		Buffer.from(refV2.commit.pluginManifest.contents, "base64").toString(
			"utf8",
		),
	);
	expect(manifest.name).toBe("flight-ops-ontology-plugin");
});
