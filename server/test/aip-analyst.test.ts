import { expect, test } from "bun:test";
import { pg } from "../db";
import { removeProvider, saveProvider } from "../lib/llm-providers";
import { manifest } from "../lib/persisted-queries";
import { byRid } from "../lib/store";
import aipAgents from "../services/aip-agents";
import compass from "../services/compass";
import aipAnalyst, {
	ANALYSES_FOLDER_NAME,
	analysisVersionsPage,
	analysisVersionView,
} from "../services/aip-analyst";
import { createGlobalBranch } from "../services/branches";
import { resolveQuery } from "../services/graphql-gateway";

const call = async (method: string, suffix: string, value: unknown = {}) => {
	const url = new URL(`http://localhost/aip-analyst/api${suffix}`);
	const response = await aipAnalyst.handle({
		req: new Request(url),
		url,
		path: url.pathname,
		method,
		body: async () => value,
	});
	if (!response) throw new Error(`Unhandled ${suffix}`);
	return response;
};

const content = (message: string) => ({
	analystAnalysisContentV1: {
		activeTabId: "tab-1",
		settings: {
			modelSettings: {
				modelRid: "ri.language-model-service..language-model.test",
				modelConfig: { type: "lmsModelConfig", lmsModelConfig: {} },
			},
			contextItemDefaults: {},
			objectTypeGroupRids: ["ri.ontology.main.object-type-group.one"],
			compassProjectRids: [],
			enabledTools: { type: "toolNames", toolNames: ["object_search_tool"] },
		},
		tabs: [
			{
				tabId: "tab-1",
				tabTitle: "Chat",
				createdAtTime: 1,
				updatedAtTime: 2,
				contextItems: [
					{
						contextItemId: "item-1",
						contextItem: {
							type: "frontendContextItem",
							frontendContextItem: {
								content: { type: "user-message-v1", data: { prompt: message } },
							},
						},
					},
				],
			},
		],
	},
});

test("analyses are created in a folder, versioned and persisted", async () => {
	const missingFolder = await call("POST", "/analysis/create", {
		analysisName: "A",
		folderRid: "ri.compass.main.folder.nope",
	});
	expect(missingFolder.status).toBe(404);
	const blank = await call("POST", "/analysis/create", { analysisName: "  " });
	expect(blank.status).toBe(400);

	const { analysisRid } = await (
		await call("POST", "/analysis/create", { analysisName: "Quarterly" })
	).json();
	expect(analysisRid).toMatch(/^ri\.aip-analyst\.\.analysis\./);
	const resource = byRid(analysisRid);
	expect(resource?.type).toBe("aip-analyst-analysis");
	expect(resource?.name).toBe("Quarterly");
	expect(resource?.parent).toBe("ri.compass.main.folder.home");

	const stale = await call("POST", "/analysis/update", {
		analysisRid,
		expectedLatestVersion: 5,
		analysisContent: content("x"),
	});
	expect(stale.status).toBe(409);
	const first = await call("POST", "/analysis/update", {
		analysisRid,
		expectedLatestVersion: 0,
		analysisContent: content("first"),
	});
	expect(await first.json()).toEqual({ analysisVersion: 1 });
	await call("POST", "/analysis/update", {
		analysisRid,
		expectedLatestVersion: 1,
		analysisContent: content("second"),
	});

	const latest = await (
		await call("GET", `/analysis/get-latest/${analysisRid}`)
	).json();
	expect(latest.analysisVersion).toBe(2);
	expect(
		latest.analysisContent.analystAnalysisContentV1.tabs[0].contextItems[0]
			.contextItem.frontendContextItem.content.data.prompt,
	).toBe("second");
	const olderResponse = await call("GET", `/analysis/get/${analysisRid}/1`);
	expect(olderResponse.status).toBe(200);
	const older = await olderResponse.json();
	expect(older.analysisVersion).toBe(1);
	expect(older.analysisRid).toBe(analysisRid);
	expect(
		older.analysisContent.analystAnalysisContentV1.tabs[0].contextItems[0]
			.contextItem.frontendContextItem.content.data.prompt,
	).toBe("first");
	expect((await call("GET", `/analysis/get/${analysisRid}/9`)).status).toBe(
		404,
	);
	expect((await call("GET", "/analysis/get-latest/ri.nope")).status).toBe(404);

	const history = await (
		await call("POST", "/analysis/version-history", { analysisRid })
	).json();
	expect(
		history.values.map((v: { analysisVersion: number }) => v.analysisVersion),
	).toEqual([2, 1, 0]);
	expect(history.nextPageToken).toBeNull();
	const paged = await (
		await call("POST", "/analysis/version-history", {
			analysisRid,
			pageSize: 2,
		})
	).json();
	expect(paged.values).toHaveLength(2);
	expect(paged.nextPageToken).toBe("2");

	const rows =
		await pg`select version from aip_analyst_versions where rid = ${analysisRid} order by version`;
	expect(rows.map((row: { version: number }) => row.version)).toEqual([
		0, 1, 2,
	]);
});

test("graphql views mirror the stored analysis", async () => {
	const { analysisRid } = await (
		await call("POST", "/analysis/create", { analysisName: "Graph view" })
	).json();
	await call("POST", "/analysis/update", {
		analysisRid,
		expectedLatestVersion: 0,
		analysisContent: content("hello"),
	});
	const latest = analysisVersionView(analysisRid);
	expect(latest?.version).toBe(1);
	expect(latest?.content.activeTabId).toBe("tab-1");
	expect(latest?.content.settings.modelSettings.languageModelRid).toBe(
		"ri.language-model-service..language-model.test",
	);
	expect(latest?.content.settings.modelSettings.modelConfig).toMatchObject({
		__typename: "AipAnalystLmsModelConfig",
	});
	expect(latest?.content.settings.objectTypeGroups).toEqual([
		{ objectTypeGroupRid: "ri.ontology.main.object-type-group.one" },
	]);
	expect(latest?.content.settings.enabledTools).toEqual({
		__typename: "AipAnalystToolNames",
		toolNames: ["object_search_tool"],
	});
	expect(latest?.content.tabs[0].contextItems[0]).toEqual({
		contextItemId: "item-1",
		contextItem: {
			__typename: "AipAnalystFrontendContextItem",
			content: { type: "user-message-v1", data: { prompt: "hello" } },
		},
	});
	expect(analysisVersionView(analysisRid, 0)?.content.tabs).toEqual([]);
	expect(analysisVersionView(analysisRid, 7)).toBeNull();
	expect(analysisVersionView("ri.nope")).toBeNull();

	const page = analysisVersionsPage(analysisRid, undefined, 1);
	expect(page.versions.map((entry) => entry.version)).toEqual([1]);
	expect(page.nextPageToken).toBe("1");
	const rest = analysisVersionsPage(analysisRid, "1", 1);
	expect(rest.versions.map((entry) => entry.version)).toEqual([0]);
	expect(rest.nextPageToken).toBeNull();
});

test("every stored context item type round-trips in order for reopen", async () => {
	const { analysisRid } = await (
		await call("POST", "/analysis/create", { analysisName: "Reopen view" })
	).json();
	const stored = [
		{ type: "user-message-v1", data: { prompt: "chart flights" } },
		{
			type: "vega-visualization-tool",
			data: { id: "viz-1", spec: { mark: "bar" } },
		},
		{ type: "error-message-v1", data: { id: "err-1", errorMessage: "boom" } },
	];
	const body = content("unused");
	const tab = body.analystAnalysisContentV1.tabs[0] as Record<string, unknown>;
	tab.contextItems = stored.map((value, index) => ({
		contextItemId: `item-${index}`,
		contextItem: {
			type: "frontendContextItem",
			frontendContextItem: { content: value },
		},
	}));
	tab.inputContextItemIds = ["item-0"];
	tab.collapsedContextItemIds = ["item-1"];
	const response = await call("POST", "/analysis/update", {
		analysisRid,
		expectedLatestVersion: 0,
		analysisContent: body,
	});
	expect(response.status).toBe(200);
	const reopened = analysisVersionView(analysisRid)?.content.tabs[0];
	expect(reopened?.inputContextItemIds).toEqual(["item-0"]);
	expect(reopened?.collapsedContextItemIds).toEqual(["item-1"]);
	expect(
		reopened?.contextItems.map(
			(item: { contextItem: { content: unknown } }) => item.contextItem.content,
		),
	).toEqual(stored);
	const latest = await (
		await call("GET", `/analysis/get-latest/${analysisRid}`)
	).json();
	expect(
		latest.analysisContent.analystAnalysisContentV1.tabs[0].contextItems,
	).toHaveLength(3);
});

test("group skills persist per enrollment in the client reader shape", async () => {
	const enrollment = "ri.multipass..enrollment.custom";
	const set = await call(
		"POST",
		`/group-skills/${enrollment}/groups/skills/set`,
		{
			groupSkills: {
				g1: [
					{ target: { skill: { skillRid: "s1" } }, enabled: false },
					"s2",
					{ skillRid: "s3" },
				],
				g2: "ignored",
			},
		},
	);
	expect(set.status).toBe(204);
	const read = await (
		await call("POST", `/group-skills/${enrollment}/groups/skills`, {
			groupIds: ["g1", "g2", "g3"],
		})
	).json();
	expect(read.groupSkills).toEqual({
		g1: [
			{ target: { skill: { skillRid: "s1" } }, enabled: false },
			{ target: { skill: { skillRid: "s2" } }, enabled: true },
			{ target: { skill: { skillRid: "s3" } }, enabled: true },
		],
		g2: [],
		g3: [],
	});
});

test("the everyone group inherits the seeded skill on the default enrollment", async () => {
	const read = await (
		await call(
			"POST",
			"/group-skills/ri.multipass..enrollment.0000/groups/skills",
			{ groupIds: ["cddb1cdc-0eff-4dda-a2ff-80c7b405ac00", "unknown"] },
		)
	).json();
	expect(read.groupSkills["cddb1cdc-0eff-4dda-a2ff-80c7b405ac00"]).toEqual([
		{
			target: {
				skill: { skillRid: "ri.aip-agents.main.skill.flights-ops-briefing" },
			},
			enabled: true,
		},
	]);
	expect(read.groupSkills.unknown).toEqual([]);
	const other = await (
		await call("POST", "/group-skills/other/groups/skills", {
			groupIds: ["cddb1cdc-0eff-4dda-a2ff-80c7b405ac00"],
		})
	).json();
	expect(other.groupSkills["cddb1cdc-0eff-4dda-a2ff-80c7b405ac00"]).toEqual([]);
});

test("runtime config and languageModelsV4 resolve default model categories by creator", async () => {
	const runtime = (await resolveQuery(manifest.GetAipAnalystRuntimeConfig, {})) as {
		me: {
			organization: {
				aipAnalystRuntimeConfig: {
					defaultSettings: {
						modelSettings: {
							defaultModelCategory: string;
							modelCreatorPreferences: string[];
						};
					};
				};
			};
		};
	};
	expect(
		runtime.me.organization.aipAnalystRuntimeConfig.defaultSettings
			.modelSettings,
	).toEqual({
		__typename: "AipAnalystOrganizationModelSettings",
		defaultModelCategory: "BALANCED",
		modelCreatorPreferences: ["ANTHROPIC", "OPEN_SOURCE"],
	});

	const now = new Date().toISOString();
	await saveProvider({
		id: "test-local",
		name: "Test Local",
		type: "openai-compatible",
		baseUrl: "http://127.0.0.1:6330",
		apiKey: null,
		keyHint: null,
		models: ["local-chat"],
		createdAt: now,
		updatedAt: now,
	});
	try {
		const openSource = (await resolveQuery(manifest.LanguageModelsByCreatorQuery, {
			creator: "OPEN_SOURCE",
			attribution: { user: {} },
			pageSize: 20,
			requestPriority: "CRITICAL",
		})) as {
			languageModelsV4: {
				values: Array<{ displayName: string; modelCreator: string }>;
			};
		};
		expect(
			openSource.languageModelsV4.values.some(
				(m) => m.displayName === "local-chat" && m.modelCreator === "OPEN_SOURCE",
			),
		).toBe(true);

		const anthropic = (await resolveQuery(manifest.LanguageModelsByCreatorQuery, {
			creator: "ANTHROPIC",
			attribution: { user: {} },
			pageSize: 20,
			requestPriority: "CRITICAL",
		})) as {
			languageModelsV4: { values: Array<{ displayName: string }> };
		};
		expect(
			anthropic.languageModelsV4.values.some(
				(m) => m.displayName === "local-chat",
			),
		).toBe(false);
	} finally {
		await removeProvider("test-local");
	}
});

test("AipSkillsService creates, versions, and exposes AIP_SKILL resources", async () => {
	const callSkills = async (
		method: string,
		suffix: string,
		value: unknown = {},
	) => {
		const url = new URL(`http://localhost/aip-agents/api${suffix}`);
		const response = await aipAgents.handle({
			req: new Request(url),
			url,
			path: url.pathname,
			method,
			body: async () => value,
		});
		if (!response) throw new Error(`Unhandled ${suffix}`);
		return response;
	};

	const seeded = await (
		await callSkills(
			"GET",
			"/skills/ri.aip-agents.main.skill.flights-ops-briefing/latest",
		)
	).json();
	expect(seeded.skill).toMatchObject({
		rid: "ri.aip-agents.main.skill.flights-ops-briefing",
		version: "0.1",
		content: {
			name: "flights-ops-briefing",
		},
	});

	const created = await (
		await callSkills("POST", "/skills/create", {
			parentFolder: "ri.compass.main.folder.proj-demo",
			compassName: "route-delay-triage",
			skillContent: {
				name: "route-delay-triage",
				whenToUse: "Use when triaging delayed routes.",
				skillText: "Group delayed routes by origin airport.",
			},
		})
	).json();
	const skillRid = created.skill.rid as string;
	expect(skillRid).toStartWith("ri.aip-agents.main.skill.");
	expect(created.skill.version).toBe("0.1");
	expect(byRid(skillRid)?.type).toBe("aip-skill");

	const saved = await (
		await callSkills("POST", `/skills/${skillRid}/save`, {
			expectedLatestSavedVersion: "0.1",
			updatedSkillContent: {
				name: "route-delay-triage",
				whenToUse: "Use when triaging delayed or cancelled routes.",
				skillText: "Group delayed and cancelled routes by origin airport.",
			},
		})
	).json();
	expect(saved.skill.version).toBe("0.2");
	expect(saved.skill.content.whenToUse).toBe(
		"Use when triaging delayed or cancelled routes.",
	);

	const conflict = await callSkills("POST", `/skills/${skillRid}/save`, {
		expectedLatestSavedVersion: "0.1",
		updatedSkillContent: {
			name: "route-delay-triage",
			whenToUse: "stale",
			skillText: "stale",
		},
	});
	expect(conflict.status).toBe(409);

	const v1 = await (
		await callSkills("PUT", `/skills/${skillRid}/version`, { version: "0.1" })
	).json();
	expect(v1.skill.content.whenToUse).toBe("Use when triaging delayed routes.");

	const search = (await resolveQuery(
		"query SearchSkills { searchResourcesV2(filter: {types: [AIP_SKILL]}, pageSize: 20) { results { resource { rid name type { service type iconName } openUrl } } } }",
		{},
	)) as {
		searchResourcesV2: {
			results: Array<{
				resource: {
					rid: string;
					name: string;
					type: { service: string; type: string; iconName: string };
					openUrl: string;
				};
			}>;
		};
	};
	const found = search.searchResourcesV2.results.find(
		(entry) => entry.resource.rid === skillRid,
	);
	expect(found?.resource).toMatchObject({
		rid: skillRid,
		name: "route-delay-triage",
		type: {
			service: "aip-agents",
			type: "skill",
			iconName: "aip-skills",
		},
		openUrl: `/workspace/ai-fde/skills/view/${skillRid}`,
	});
});

test("AipSkillsService keeps branch versions apart from the default branch", async () => {
	const callSkills = async (method: string, suffix: string, value: unknown = {}) => {
		const url = new URL(`http://localhost/aip-agents/api${suffix}`);
		const response = await aipAgents.handle({
			req: new Request(url),
			url,
			path: url.pathname,
			method,
			body: async () => value,
		});
		if (!response) throw new Error(`Unhandled ${suffix}`);
		return response;
	};
	const content = (whenToUse: string, skillText: string) => ({ name: "branched-skill", whenToUse, skillText });
	const { skill } = await (
		await callSkills("POST", "/skills/create", {
			parentFolder: "ri.compass.main.folder.proj-demo",
			compassName: "branched-skill",
			skillContent: content("first", "first"),
		})
	).json();
	const { rid: branchRid } = await createGlobalBranch({
		name: `skills ${crypto.randomUUID()}`,
		description: "",
		namespaceRid: "",
		ontologyRid: "",
		createdBy: "test",
	});
	const main = { type: "defaultBranch", defaultBranch: {} };
	const branch = { type: "nonDefaultBranch", nonDefaultBranch: { branchRid } };
	const path = `/skills/${skill.rid}/v2`;
	const latest = async (target: unknown) => (await callSkills("PUT", `${path}/latest`, { branch: target })).json();
	const versions = async (target: unknown) =>
		(await (await callSkills("PUT", `${path}/version-history`, { branch: target })).json()).versions.map(
			(entry: { version: string }) => entry.version,
		);

	const missing = await callSkills("PUT", `${path}/latest`, { branch });
	expect(missing.status).toBe(404);
	expect((await missing.json()).errorName).toBe("AipAgents:SkillNotOnBranch");

	const unknown = await callSkills("POST", `${path}/save`, {
		branch: { type: "nonDefaultBranch", nonDefaultBranch: { branchRid: "ri.global-branch.main.branch.missing" } },
		updatedSkillContent: content("x", "x"),
	});
	expect(unknown.status).toBe(404);

	const saved = await callSkills("POST", `${path}/save`, {
		branch,
		expectedLatestSavedVersion: "0.1",
		updatedSkillContent: content("first", "branch text"),
	});
	expect((await saved.json()).skill.version).toBe("0.2");
	expect((await latest(branch)).skill.content.skillText).toBe("branch text");
	expect((await latest(main)).skill).toMatchObject({ version: "0.1", content: { skillText: "first" } });
	expect(await versions(branch)).toEqual(["0.2", "0.1"]);
	expect(await versions(main)).toEqual(["0.1"]);

	const mainSave = await callSkills("POST", `${path}/save`, {
		branch: main,
		expectedLatestSavedVersion: "0.1",
		updatedSkillContent: content("main when", "first"),
	});
	expect((await mainSave.json()).skill.version).toBe("0.3");
	expect(byRid(skill.rid)?.description).toBe("main when");

	const rebased = await callSkills("POST", `${path}/rebase`, { branch });
	expect((await rebased.json()).skill).toMatchObject({
		version: "0.4",
		content: { whenToUse: "main when", skillText: "branch text" },
	});
	expect(await versions(main)).toEqual(["0.3", "0.1"]);

	await callSkills("POST", `${path}/save`, { branch: main, updatedSkillContent: content("main when", "main text") });
	expect((await callSkills("POST", `${path}/rebase`, { branch })).status).toBe(409);
});

test("the analyst home finds its save folder and lists an analysis created there", async () => {
	const get = async (path: string) => {
		const url = new URL(`http://localhost${path}`);
		const response = await compass.handle({
			req: new Request(url),
			url,
			path: url.pathname,
			method: "GET",
			body: async () => ({}),
		} as never);
		if (!response) throw new Error(`Unhandled ${path}`);
		return response;
	};
	const home = await (await get("/compass/api/folders/home/v2")).json();
	const response = await get(
		`/compass/api/resources?path=${encodeURIComponent(`${home.path}/${ANALYSES_FOLDER_NAME}`)}`,
	);
	expect(response.status).toBe(200);
	const folder = await response.json();
	expect(folder.name).toBe(ANALYSES_FOLDER_NAME);
	expect(folder.rid).toBe("ri.compass.main.folder.aip-analyses");

	const analysisName = "Departure review";
	const created = await call("POST", "/analysis/create", {
		analysisName,
		folderRid: folder.rid,
	});
	expect(created.status).toBe(200);
	const { analysisRid } = await created.json();
	const results = await resolveQuery(
		`query SearchAnalysesQuery($text: String, $pageSize: Int!) {
			searchResourcesV2(
				filter: {servicesAndTypes: [{service: "aip-analyst", type: "analysis"}], text: $text, trashedStatus: [NOT_TRASHED]}
				pageSize: $pageSize
			) { results { resource { rid name } } }
		}`,
		{ text: analysisName, pageSize: 10 },
	);
	expect(results).toEqual({
		__typename: "Query",
		searchResourcesV2: {
			__typename: "ResourceSearchResultsPage",
			results: [
				{
					__typename: "ResourceSearchResult",
					resource: {
						__typename: "ResourceMetadata",
						rid: analysisRid,
						name: analysisName,
					},
				},
			],
		},
	});
});
