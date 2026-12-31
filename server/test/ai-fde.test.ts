import { expect, test } from "bun:test";
import { kvGet, kvSet } from "../db";
import { createUser } from "../lib/accounts";
import { type CurrentUser, fallbackUser, userContext } from "../lib/current-user";
import { resources } from "../lib/store";
import aiFde from "../services/ai-fde";
import gateway from "../services/graphql-gateway";

const call = async (method: string, path: string, value: unknown = {}) => {
	const url = new URL(`http://localhost${path.startsWith("/ai-fde/api/") ? path : `/ai-fde/api${path}`}`);
	const response = await aiFde.handle({
		req: new Request(url),
		url,
		path: url.pathname,
		method,
		body: async () => value,
	});
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};

const graphql = async (query: string, variables: unknown) => {
	const url = new URL("http://localhost/graphql-gateway/api/bulk");
	const response = await gateway.handle({
		url,
		path: url.pathname,
		method: "POST",
		req: new Request(url, { method: "POST" }),
		body: async () => ({
			operations: { op: query },
			requests: [{ hash: "op", variables }],
		}),
	});
	if (!response) throw new Error("gateway did not handle the batch");
	return JSON.parse((await response.text()).trim().slice(5)).data;
};

const item = (id: string, text: string, children: string[] = []) => ({
	contextItemId: id,
	typeAndVersion: { contextItemType: "textMessage", contextItemVersion: 0 },
	content: [{ id, type: "textMessage", text }],
	fallbackMessages: [
		{
			role: "USER",
			contents: [
				{ type: "text", text },
				{
					type: "toolUsage",
					toolUsage: { toolName: "run", toolInput: { a: 1 }, toolUseId: "u1" },
				},
				{
					type: "toolResponse",
					toolResponse: {
						toolUseId: "u1",
						result: {
							type: "success",
							success: { contents: [{ type: "text", text: "ok" }] },
						},
					},
				},
			],
		},
	],
	childContextItemsOrder: children,
});

test("threads are created, versioned, forked, listed and deleted", async () => {
	const created = await (
		await call("POST", "/threads/create", {
			threadName: "First session",
			contextItems: [],
			agentState: { mode: "build" },
			applicationType: "AI_FDE",
		})
	).json();
	const id = created.threadId as string;
	expect(created.metadata.threadVersion).toBe("1");

	const written = await (
		await call("PUT", `/threads/${id}/update`, {
			currentVersion: "1",
			itemIdsInOrder: ["a", "b"],
			itemsToWrite: [
				item("a", "hello", ["c"]),
				item("b", "world"),
				item("c", "child"),
			],
		})
	).json();
	expect(written.metadata.threadVersion).toBe("2");

	const stale = await call("PUT", `/threads/${id}/update`, {
		currentVersion: "1",
		itemIdsInOrder: [],
		itemsToWrite: [],
	});
	expect(stale.status).toBe(409);
	const staleBody = await stale.json();
	expect(staleBody.errorName).toBe("AiFde:ThreadVersionMismatch");
	expect(staleBody.parameters.providedVersion).toBe("1");
	expect(staleBody.parameters.expectedVersion).toBe("2");

	const renamed = await (
		await call("PUT", `/threads/${id}/metadata`, {
			currentVersion: "2",
			threadNameModification: "Renamed",
			agentStateModification: { effort: "high" },
		})
	).json();
	expect(renamed.metadata.threadVersion).toBe("3");
	const metaV2 = await (await call("GET", `/threads/${id}/metadataV2`)).json();
	expect(metaV2.full.name).toBe("Renamed");
	const userThreads = await (await call("GET", "/threads/user-threads")).json();
	expect(userThreads.threads.some((thread: { id: string }) => thread.id === id)).toBe(true);
	const meta = await (await call("GET", `/threads/${id}/metadata`)).json();
	expect(meta.name).toBe("Renamed");
	expect(meta.agentState).toEqual({ mode: "build", effort: "high" });
	expect(meta.contextItemsOrder).toEqual(["a", "b"]);

	const page = await (
		await call("PUT", `/threads/${id}/contentsV3`, { pageSize: 2 })
	).json();
	expect(
		page.contextItems.map(
			(entry: { contextItemId: string }) => entry.contextItemId,
		),
	).toEqual(["a", "b"]);
	expect(page.nextPageToken).toBe("2");

	const forked = await (
		await call("POST", `/threads/${id}/fork`, {
			forkFrom: "a",
			threadName: "Fork",
		})
	).json();
	const forkContents = await (
		await call("GET", `/threads/${forked.forkedThreadId}/contentsV2`)
	).json();
	expect(
		forkContents.contextItems.map(
			(entry: { contextItemId: string }) => entry.contextItemId,
		),
	).toEqual(["a", "c"]);

	const dropped = await (
		await call("PUT", `/threads/${id}/update`, {
			currentVersion: "3",
			itemIdsInOrder: ["b"],
			itemsToWrite: [],
		})
	).json();
	expect(dropped.metadata.threadVersion).toBe("4");
	const remaining = await (await call("GET", `/threads/${id}/contents`)).json();
	expect(
		remaining.contextItems.map(
			(entry: { contextItemId: string }) => entry.contextItemId,
		),
	).toEqual(["b"]);

	const listed = await (
		await call(
			"GET",
			"/threads/user-threads-v2?applicationType=AI_FDE&pageSize=10",
		)
	).json();
	const names = listed.threads.map(
		(entry: { full: { name: string } }) => entry.full.name,
	);
	expect(names).toContain("Renamed");
	expect(names).toContain("Fork");

	expect((await call("DELETE", `/threads/${id}/delete-thread`)).status).toBe(
		200,
	);
	expect((await call("GET", `/threads/${id}/metadata`)).status).toBe(404);
	await call("DELETE", `/threads/${forked.forkedThreadId}/delete-thread`);
});

test("graphql thread queries return what the client fragments select", async () => {
	const created = await graphql(
		"mutation CreateThreadMutation($threadName: String!, $applicationType: AiFdeApplicationType!) { createAiFdeThreadV2(threadName: $threadName, contextItems: [], agentState: {}, applicationType: $applicationType) { id version _id } }",
		{ threadName: "GraphQL session", applicationType: "AI_FDE" },
	);
	const id = created.createAiFdeThreadV2.id as string;
	expect(created.createAiFdeThreadV2.version).toBe("1");
	await call("PUT", `/threads/${id}/update`, {
		currentVersion: "1",
		itemIdsInOrder: ["a"],
		itemsToWrite: [item("a", "hello")],
	});

	const loaded = await graphql(
		"query ThreadContextItemsPageQuery($threadId: String!, $pageToken: PageToken, $pageSize: Int!) { aiFdeThreadV2(id: $threadId) { contextItemsV2(pageSize: $pageSize, pageToken: $pageToken) { contextItems { id content contextItemType contextItemVersion childContextItemsOrder fallbackMessages { ... on AiFdeMessage { role contents { ... on AiFdeMessageContent { ... on AiFdeTextMessage { text } ... on AiFdeToolUsageMessage { toolUseId toolInput toolName } ... on AiFdeToolResponseMessage { toolUseId toolResponse { ... on AiFdeToolResponseSuccess { content { ... on AiFdeTextMessage { text } } } } } } } } } _id } nextPageToken } } }",
		{ threadId: id, pageSize: 50 },
	);
	const [entry] = loaded.aiFdeThreadV2.contextItemsV2.contextItems;
	expect(entry.content).toEqual({
		id: "a",
		type: "textMessage",
		text: "hello",
	});
	expect(entry.contextItemType).toBe("textMessage");
	const [message] = entry.fallbackMessages;
	expect(message.role).toBe("USER");
	expect(message.contents[0].text).toBe("hello");
	expect(message.contents[1].toolName).toBe("run");
	expect(message.contents[2].toolResponse.content[0].text).toBe("ok");

	const listed = await graphql(
		"query AvailableThreadsQuery($pageSize: Int!, $applicationType: AiFdeApplicationType!) { aiFdeThreadsV2(pageSize: $pageSize, applicationType: $applicationType) { ... on AiFdeFullThreadMetadata { id name createdAt lastUpdatedAt _id } } }",
		{ pageSize: 20, applicationType: "AI_FDE" },
	);
	expect(
		listed.aiFdeThreadsV2.map((thread: { name: string }) => thread.name),
	).toContain("GraphQL session");

	await call("PUT", `/threads/${id}/update`, {
		currentVersion: "2",
		itemIdsInOrder: ["a", "b", "c"],
		itemsToWrite: [item("b", "second"), item("c", "third")],
	});
	const pageQuery =
		"query ThreadContextItemsPageQuery($threadId: String!, $pageToken: PageToken, $pageSize: Int!) { aiFdeThreadV2(id: $threadId) { contextItemsV2(pageSize: $pageSize, pageToken: $pageToken) { contextItems { id _id } nextPageToken } } }";
	const first = await graphql(pageQuery, { threadId: id, pageSize: 2 });
	expect(
		first.aiFdeThreadV2.contextItemsV2.contextItems.map(
			(entry: { id: string }) => entry.id,
		),
	).toEqual(["a", "b"]);
	expect(first.aiFdeThreadV2.contextItemsV2.nextPageToken).toBe("2");
	const second = await graphql(pageQuery, {
		threadId: id,
		pageSize: 2,
		pageToken: "2",
	});
	expect(
		second.aiFdeThreadV2.contextItemsV2.contextItems.map(
			(entry: { id: string }) => entry.id,
		),
	).toEqual(["c"]);
	expect(second.aiFdeThreadV2.contextItemsV2.nextPageToken).toBeNull();

	const version = await graphql(
		"query GetCurrentThreadVersionQuery($threadId: String!) { aiFdeThreadV2(id: $threadId) { metadata { version } } }",
		{ threadId: id },
	);
	expect(version.aiFdeThreadV2.metadata.version).toBe("3");
	const removed = await graphql(
		"mutation DeleteThreadMutation($threadId: String!, $threadVersion: String!) { deleteAiFdeThread(threadId: $threadId, threadVersion: $threadVersion) }",
		{ threadId: id, threadVersion: "3" },
	);
	expect(removed.deleteAiFdeThread).toBe(true);
});

test("user and enrollment settings persist modifications", async () => {
	const initial = await (await call("GET", "/ai-fde/api/settings")).json();
	expect(initial.skillEnablementSettings.skillConfigs).toBeDefined();
	await call("POST", "/ai-fde/api/settings", {
		attributionSettings: { type: "unchanged", unchanged: {} },
		skillEnablementSettings: {
			type: "modification",
			modification: {
				skillConfigs: {
					"ri.skill.a": { type: "standard", standard: { enabled: false } },
				},
			},
		},
	});
	await call("POST", "/settings", {
		attributionSettings: {
			type: "modification",
			modification: { defaultProjectRid: "ri.compass.main.folder.p" },
		},
	});
	const updated = await (await call("GET", "/ai-fde/api/settings")).json();
	const other = await userContext.run({ ...fallbackUser, id: "settings-other-user" }, async () => (await call("GET", "/ai-fde/api/settings")).json());
	expect(other.skillEnablementSettings.skillConfigs["ri.skill.a"]).toBeUndefined();
	expect(
		updated.skillEnablementSettings.skillConfigs["ri.skill.a"].standard.enabled,
	).toBe(false);
	expect(updated.attributionSettings.defaultProjectRid).toBe(
		"ri.compass.main.folder.p",
	);

	expect(
		(
			await (
				await call(
					"GET",
					"/enrollment-settings/main-agent-model-category/resolved",
				)
			).json()
		).modelCategory,
	).toBe("BALANCED");
	const rid = "ri.control-panel.main.enrollment.fossantir";
	await call("PUT", `/enrollment-settings/${rid}/model-settings`, {
		mainAgentModelCategory: "SMART",
	});
	expect(
		(
			await (
				await call(
					"GET",
					"/enrollment-settings/main-agent-model-category/resolved",
				)
			).json()
		).modelCategory,
	).toBe("SMART");
	const storedModels = await (await call("GET", `/enrollment-settings/${rid}/model-settings`)).json();
	expect(storedModels.mainAgentModelCategory).toBe("SMART");
	await call("PUT", `/enrollment-settings/${rid}/model-settings`, {});
	await call("PUT", `/enrollment-settings/${rid}/promoted-skills`, {
		skills: { "ri.skill.a": { type: "allUsers", allUsers: {} } },
	});
	const storedSkills = await (await call("GET", `/enrollment-settings/${rid}/promoted-skills`)).json();
	expect(Object.keys(storedSkills.skills)).toEqual(["ri.skill.a"]);
	const resolved = await (
		await call("GET", "/enrollment-settings/promoted-skills/resolved")
	).json();
	expect(Object.keys(resolved.skills)).toEqual(["ri.skill.a"]);
	await call("PUT", `/enrollment-settings/${rid}/promoted-skills`, {
		skills: {},
	});
	expect(
		(
			await call("PUT", `/enrollment-settings/${rid}/model-settings`, {
				mainAgentModelCategory: "HUGE",
			})
		).status,
	).toBe(400);
});

test("settings and resolved bodies match the client readers", async () => {
	const settings = await (await call("GET", "/settings")).json();
		expect(settings.skillEnablementSettings.skillConfigs).toBeDefined();
		expect(settings.attributionSettings).toBeDefined();
		expect(settings.bulkToolApprovalSettings).toBeDefined();
		expect(settings.modelSelectionSettings.initialMainAgentModelCategory).toBeDefined();
		expect(settings.modelSelectionSettings.fast).toBeDefined();
		expect(settings.modelSelectionSettings.balanced).toBeDefined();
		expect(settings.modelSelectionSettings.smart).toBeDefined();
		await call("POST", "/settings", {
			attributionSettings: { type: "unchanged", unchanged: {} },
			skillEnablementSettings: {
				type: "modification",
				modification: {
					skillConfigs: {
						"ri.skill.b": { type: "standard", standard: { enabled: true } },
					},
				},
			},
			modelSelectionSettings: {
				type: "modification",
				modification: {
					initialMainAgentModelCategory: {
						type: "override",
						override: "SMART",
					},
				},
			},
			bulkToolApprovalSettings: { type: "unchanged", unchanged: {} },
		});
		const after = await (await call("GET", "/settings")).json();
		expect(after.skillEnablementSettings.skillConfigs["ri.skill.b"].standard.enabled).toBe(
			true,
		);
		expect(
			after.modelSelectionSettings.initialMainAgentModelCategory.override,
		).toBe("SMART");

		const rid = "ri.control-panel.main.enrollment.fossantir";
		await call("PUT", `/enrollment-settings/${rid}/model-settings`, {
			mainAgentModelCategory: "FAST",
		});
		const resolvedCategory = await (await call("GET", "/enrollment-settings/main-agent-model-category/resolved")).json();
		expect(resolvedCategory.modelCategory).toBe("FAST");
		expect(
			(
				await call("PUT", `/enrollment-settings/${rid}/model-settings`, {
					mainAgentModelCategory: "BOGUS",
				})
			).status,
		).toBe(400);
		await call("PUT", `/enrollment-settings/${rid}/model-settings`, {});
		expect(
			(
				await (
					await call(
						"GET",
						"/enrollment-settings/main-agent-model-category/resolved",
					)
				).json()
			).modelCategory,
		).toBe("BALANCED");

		await call("PUT", `/enrollment-settings/${rid}/promoted-skills`, {
			skills: { "ri.skill.c": { type: "allUsers", allUsers: {} } },
		});
		const resolvedSkills = await (
			await call("GET", "/enrollment-settings/promoted-skills/resolved")
		).json();
		expect(Object.keys(resolvedSkills.skills)).toEqual(["ri.skill.c"]);
	});

test("unknown threads and endpoints are rejected", async () => {
	expect((await call("GET", "/threads/nope/metadata")).status).toBe(404);
	expect((await call("GET", "/threads/%E0%A4%A/metadata")).status).toBe(404);
	const lost = await (
		await call("POST", "/admin/load-lost-markings", {
			requests: [{ userId: "u", threadId: "t" }],
		})
	).json();
	expect(lost.responses).toEqual([
		{ type: "failure", failure: { threadId: "t" } },
	]);
	const created = await (
		await call("POST", "/threads/create", {
			threadName: "Marked",
			applicationType: "AI_FDE",
		})
	).json();
	for (const path of ["/admin/load-lost-markings", "/admin/remove-markings"]) {
		const answer = await (
			await call("POST", path, {
				requests: [{ threadId: created.threadId }, { threadId: "missing" }],
			})
		).json();
		expect(answer.responses.map((entry: { type: string }) => entry.type)).toEqual(
			["success", "failure"],
		);
		expect(answer.responses[0].success.lostMarkings).toEqual([]);
	}
	await call("DELETE", `/threads/${created.threadId}/delete-thread`);
});

test("a session is redacted once its owner loses a marking of the data it read", async () => {
	const suffix = crypto.randomUUID().slice(0, 8);
	const { id, username } = await createUser({ username: `fde-${suffix}`, isAdmin: false });
	const user: CurrentUser = { id, username, displayName: username, email: "", isAdmin: false };
	const as = <T>(run: () => Promise<T>) => userContext.run(user, run);
	const [held, never] = [`marking-held-${suffix}`, `marking-never-${suffix}`];
	const setAccess = async (access: string[]) => {
		const state = (await kvGet<{ markings?: { id: string }[] }>("multipass-markings", "state")) ?? {};
		const others = (state.markings ?? []).filter((marking) => marking.id !== held && marking.id !== never);
		await kvSet("multipass-markings", "state", {
			...state,
			markings: [...others, { id: held, categoryId: "c", isDeleted: false, access }, { id: never, categoryId: "c", isDeleted: false, access: [] }],
		});
	};
	const stamp = new Date().toISOString();
	const dataset = `ri.foundry.main.dataset.fde-${suffix}`;
	const hidden = `ri.foundry.main.dataset.fde-hidden-${suffix}`;
	resources.push(
		{ rid: dataset, name: dataset, type: "dataset", parent: null, markings: [held], createdBy: id, createdAt: stamp, updatedAt: stamp },
		{ rid: hidden, name: hidden, type: "dataset", parent: null, markings: [never], createdBy: id, createdAt: stamp, updatedAt: stamp },
	);
	const create = async (text: string) =>
		(await (await call("POST", "/threads/create", { threadName: text.slice(0, 20), applicationType: "AI_FDE" })).json()).threadId as string;
	const write = (threadId: string, text: string) =>
		call("PUT", `/threads/${threadId}/update`, { currentVersion: "1", itemsToWrite: [item("m1", text)], itemIdsInOrder: ["m1"] });
	const lostOf = async (threadId: string) =>
		(await (await call("POST", "/admin/load-lost-markings", { requests: [{ userId: id, threadId }] })).json()).responses[0];
	const query = "query ThreadQuery($id: ID!) { aiFdeThreadV2(id: $id) { id metadataV3 { ... on AiFdeFullThreadMetadata { id name } ... on AiFdeRedactedThreadMetadata { id createdAt } } contextItemsV2(pageSize: 10) { contextItems { id } } } }";

	await setAccess([id]);
	const threadId = await as(() => create("reads marked data"));
	expect((await as(() => write(threadId, `rows of ${dataset} and a mention of ${hidden}.`))).status).toBe(200);
	const unmarked = await as(() => create("reads nothing"));
	expect(await as(() => lostOf(threadId))).toEqual({ type: "success", success: { lostMarkings: [] } });
	expect((await as(() => call("GET", `/threads/${threadId}/contentsV2`))).status).toBe(200);

	await setAccess([]);
	expect(await as(() => lostOf(threadId))).toEqual({ type: "success", success: { lostMarkings: [[held]] } });
	expect(await as(() => lostOf(unmarked))).toEqual({ type: "success", success: { lostMarkings: [] } });
	expect((await lostOf(threadId)).type).toBe("failure");
	expect((await as(() => call("GET", `/threads/${threadId}/contentsV2`))).status).toBe(403);
	expect((await as(() => call("POST", `/threads/${threadId}/fork`, { forkFrom: "m1" }))).status).toBe(403);
	expect(await (await as(() => call("GET", `/threads/${threadId}/metadataV2`))).json()).toMatchObject({ type: "redacted", redacted: { id: threadId } });
	const listed = await (await as(() => call("GET", "/threads/user-threads-v2?applicationType=AI_FDE"))).json();
	expect(listed.threads.map((entry: { type: string }) => entry.type).sort()).toEqual(["full", "redacted"]);
	const redacted = (await as(() => graphql(query, { id: threadId }))).aiFdeThreadV2;
	expect(redacted.metadataV3).toMatchObject({ __typename: "AiFdeRedactedThreadMetadata", id: threadId });
	expect(redacted.metadataV3.name ?? null).toBeNull();
	expect(redacted.contextItemsV2.contextItems).toEqual([]);
	const removed = await (await as(() => call("POST", "/admin/remove-markings", { requests: [{ threadId }] }))).json();
	expect(removed.responses[0].type).toBe("failure");

	await setAccess([id]);
	expect(await as(() => lostOf(threadId))).toEqual({ type: "success", success: { lostMarkings: [] } });
	expect((await as(() => graphql(query, { id: threadId }))).aiFdeThreadV2.contextItemsV2.contextItems).toHaveLength(1);
});
