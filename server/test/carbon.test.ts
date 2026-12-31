import { expect, test } from "bun:test";
import { org, resources } from "../lib/store";
import carbon from "../services/carbon";
import { trashedRids } from "../services/compass";
import { resolveQuery } from "../services/graphql-gateway";

test("carbon creates, versions, searches and rejects stale writes", async () => {
	const call = async (method: string, suffix: string, value: unknown = {}) => {
		const url = new URL(`http://localhost/carbon-server/api${suffix}`);
		const response = await carbon.handle({
			req: new Request(url),
			url,
			path: url.pathname,
			method,
			body: async () => value,
		});
		if (!response) throw new Error(`Unhandled ${suffix}`);
		return response;
	};
	const created = await (
		await call("POST", "/configuration/workspacesV2/create", {
			displayMetadata: { title: "Carbon test" },
			configuration: { moduleShortcuts: { primary: [], secondary: [] } },
		})
	).json();
	const { workspace } = created;
	expect(workspace.configuration.parameters).toEqual([]);
	expect(
		workspace.configuration.homePage.internalHomePage.columns.map(
			(column: { sections: { contents: { type: string } }[] }) =>
				column.sections[0].contents.type,
		),
	).toEqual(["modules", "objectTypes", "savedExplorations"]);
	const token = crypto.randomUUID().slice(0, 8);
	const title = `Updated carbon ${token}`;
	const update = {
		expectedCurrentVersion: 1,
		configuration: workspace.configuration,
		displayMetadata: { title },
		versionMetadata: { isMarkedAsPublished: false, parentVersion: 1 },
	};
	expect(
		await (
			await call(
				"POST",
				`/configuration/workspaceV2/${workspace.rid}/update`,
				update,
			)
		).json(),
	).toEqual({ newVersion: 2 });
	expect(
		(
			await call(
				"POST",
				`/configuration/workspaceV2/${workspace.rid}/update`,
				update,
			)
		).status,
	).toBe(409);
	const latest = await (
		await call("GET", `/configuration/workspaceV2/${workspace.rid}`)
	).json();
	expect(latest.metadata.displayMetadata.title).toBe(title);
	const old = await (
		await call("GET", `/configuration/workspaceV2/${workspace.rid}/version/1`)
	).json();
	expect(old.metadata.displayMetadata.title).toBe("Carbon test");
	const history = await (
		await call(
			"POST",
			`/configuration/workspace/${workspace.rid}/version-history`,
		)
	).json();
	expect(Number.isNaN(Date.parse(history.versionHistory[0].timestamp))).toBe(
		false,
	);
	expect(history.versionHistory[0].userId).toBeString();
	expect(
		history.versionHistory.map(
			(version: { version: number }) => version.version,
		),
	).toEqual([2, 1]);
	const search = await (
		await call("POST", "/configuration/workspace/search", {
			query: { keywords: token },
		})
	).json();
	expect(search.results.map((entry: { rid: string }) => entry.rid)).toEqual([
		workspace.rid,
	]);
	expect((await call("GET", "/configuration/workspaceV2/missing")).status).toBe(
		404,
	);
	const updates = await (
		await call("POST", `/resource-updates/${workspace.rid}/new`)
	).json();
	expect(updates.updates.welcomePage).toEqual([]);
});

test("carbon keeps workspaces and members after a restart", async () => {
	const token = crypto.randomUUID().slice(0, 8);
	const group = `group-${token}`;
	const home = "ri.carbon.main.workspace.home";
	const request = async (
		service: typeof carbon,
		method: string,
		suffix: string,
		value: unknown = {},
	) => {
		const url = new URL(`http://localhost/carbon-server/api${suffix}`);
		const response = await service.handle({
			req: new Request(url),
			url,
			path: url.pathname,
			method,
			body: async () => value,
		});
		if (!response) throw new Error(`Unhandled ${suffix}`);
		return response.json();
	};
	await request(carbon, "POST", "/configuration/workspacesV2/create", {
		displayMetadata: { title: `Restart ${token}` },
		configuration: {},
	});
	await request(
		carbon,
		"POST",
		`/configuration/workspace/${home}/members/update`,
		{
			groupsWhoAreMembers: [group],
		},
	);
	const restarted = (await import(`../services/carbon.ts?restart=${token}`))
		.default as typeof carbon;
	expect(
		await request(restarted, "GET", `/configuration/workspace/${home}/members`),
	).toEqual({
		groupsWhoAreMembers: [group],
	});
	const session = await request(
		restarted,
		"GET",
		"/configuration/config-for-carbon-sessionV2",
	);
	expect(session.allAvailableWorkspaces).toContain(home);
	const search = await request(
		restarted,
		"POST",
		"/configuration/workspace/search",
		{
			query: { keywords: `Restart ${token}` },
		},
	);
	expect(search.results).toHaveLength(1);
});

test("carbon reads published and draft versions, pages history, registers and deletes workspaces", async () => {
	const token = crypto.randomUUID().slice(0, 8);
	const request = async (
		method: string,
		suffix: string,
		value: unknown = {},
	) => {
		const url = new URL(`http://localhost/carbon-server/api${suffix}`);
		const response = await carbon.handle({
			req: new Request(url),
			url,
			path: url.pathname,
			method,
			body: async () => value,
		});
		if (!response) throw new Error(`Unhandled ${suffix}`);
		return response;
	};
	const created = (
		await (
			await request("POST", "/configuration/workspacesV2/create", {
				displayMetadata: { title: `Lifecycle ${token}` },
				configuration: {},
			})
		).json()
	).workspace;
	const rid = created.rid as string;
	const update = (
		expectedCurrentVersion: number,
		title: string,
		isMarkedAsPublished: boolean,
	) =>
		request("POST", `/configuration/workspaceV2/${rid}/update`, {
			expectedCurrentVersion,
			configuration: created.configuration,
			displayMetadata: { title },
			versionMetadata: {
				isMarkedAsPublished,
				parentVersion: expectedCurrentVersion,
			},
		});
	expect(await (await update(1, `Draft ${token}`, false)).json()).toEqual({
		newVersion: 2,
	});
	const readVersion = async (version: unknown) =>
		(
			await (
				await request("POST", "/configuration/workspaces/metadatas", {
					workspaces: [{ rid, version }],
				})
			).json()
		).workspaces[rid];
	const latestPublished = { type: "latestPublished", latestPublished: {} };
	const published = await readVersion(latestPublished);
	expect(published.versionMetadata.version).toBe(1);
	expect(published.displayMetadata.title).toBe(`Lifecycle ${token}`);
	expect((await readVersion(undefined)).versionMetadata.version).toBe(2);
	expect(
		(await (await request("GET", `/configuration/workspaceV2/${rid}`)).json())
			.metadata.displayMetadata.title,
	).toBe(`Draft ${token}`);
	expect(await (await update(2, `Promoted ${token}`, true)).json()).toEqual({
		newVersion: 3,
	});
	const promoted = await readVersion(latestPublished);
	expect(promoted.versionMetadata.version).toBe(3);
	expect(promoted.displayMetadata.title).toBe(`Promoted ${token}`);
	expect(
		(await readVersion({ type: "specificVersion", specificVersion: 2 }))
			.versionMetadata.isMarkedAsPublished,
	).toBe(false);
	const registered = resources.find((resource) => resource.rid === rid);
	expect(registered?.type).toBe("carbon-workspace");
	expect(registered?.name).toBe(`Promoted ${token}`);
	expect(registered?.parent).toBe("ri.compass.main.folder.home");
	const firstPage = await (
		await request("POST", `/configuration/workspace/${rid}/version-history`, {
			limit: 2,
		})
	).json();
	expect(
		firstPage.versionHistory.map((row: { version: number }) => row.version),
	).toEqual([3, 2]);
	expect(firstPage.nextPageToken).toBe(2);
	const secondPage = await (
		await request("POST", `/configuration/workspace/${rid}/version-history`, {
			limit: 2,
			pageToken: firstPage.nextPageToken,
		})
	).json();
	expect(
		secondPage.versionHistory.map((row: { version: number }) => row.version),
	).toEqual([1]);
	expect(secondPage.nextPageToken).toBeNull();
	const found = await (
		await request("POST", "/configuration/workspace/search", {
			query: { keywords: token },
		})
	).json();
	expect(found.results.map((entry: { rid: string }) => entry.rid)).toEqual([
		rid,
	]);
	await request("POST", `/configuration/workspace/${rid}/members/update`, {
		groupsWhoAreMembers: ["everyone"],
	});
	expect(
		await (
			await request("POST", `/configuration/workspace/${rid}/delete`)
		).json(),
	).toEqual({});
	expect(resources.some((resource) => resource.rid === rid)).toBe(false);
	expect(
		(await request("GET", `/configuration/workspaceV2/${rid}`)).status,
	).toBe(404);
	expect(
		(await request("POST", `/configuration/workspace/${rid}/delete`)).status,
	).toBe(404);
	expect(
		(
			await request(
				"POST",
				"/configuration/workspace/ri.carbon.main.workspace.home/delete",
			)
		).status,
	).toBe(400);
	const session = await (
		await request("GET", "/configuration/config-for-carbon-sessionV2")
	).json();
	expect(session.allAvailableWorkspaces).not.toContain(rid);
});

test("carbon hides trashed workspaces and keeps organization configuration", async () => {
	const token = crypto.randomUUID().slice(0, 8);
	const request = async (
		method: string,
		suffix: string,
		value: unknown = {},
	) => {
		const url = new URL(`http://localhost/carbon-server/api${suffix}`);
		const response = await carbon.handle({
			req: new Request(url),
			url,
			path: url.pathname,
			method,
			body: async () => value,
		});
		if (!response) throw new Error(`Unhandled ${suffix}`);
		return response;
	};
	const { workspace } = await (
		await request("POST", "/configuration/workspacesV2/create", {
			displayMetadata: { title: `Trash ${token}` },
			configuration: {},
		})
	).json();
	const listed = async () =>
		(
			await (
				await request("GET", "/configuration/config-for-carbon-sessionV2")
			).json()
		).allAvailableWorkspaces as string[];
	expect(await listed()).toContain(workspace.rid);
	trashedRids.add(workspace.rid);
	expect(await listed()).not.toContain(workspace.rid);
	expect(
		(await request("GET", `/configuration/workspaceV2/${workspace.rid}`))
			.status,
	).toBe(404);
	const search = await (
		await request("POST", "/configuration/workspace/search", {
			query: { keywords: token },
		})
	).json();
	expect(search.results).toEqual([]);
	trashedRids.delete(workspace.rid);
	expect(await listed()).toContain(workspace.rid);

	const { configurations } = await (
		await request("GET", "/configuration/organizations")
	).json();
	const config = configurations[org.rid];
	expect(config.displayMetadata.headerMenuOptions).toEqual({
		coreFoundryLinksSection: { coreFoundryLinks: [] },
	});
	const update = {
		expectedCurrentVersion: config.versionMetadata.version,
		parentVersion: config.versionMetadata.version,
		displayMetadata: { ...config.displayMetadata, enableDarkMode: true },
		workspaces: [workspace.rid],
	};
	const result = await (
		await request(
			"POST",
			`/configuration/organization/${org.rid}/update`,
			update,
		)
	).json();
	expect(result.newVersion).toBe(config.versionMetadata.version + 1);
	expect(
		(
			await request(
				"POST",
				`/configuration/organization/${org.rid}/update`,
				update,
			)
		).status,
	).toBe(409);
	const after = (
		await (await request("GET", "/configuration/organizations")).json()
	).configurations[org.rid];
	expect(after.workspaces).toEqual([workspace.rid]);
	trashedRids.add(workspace.rid);
	expect(
		(
			await (await request("GET", "/configuration/organizations")).json()
		).configurations[org.rid].workspaces,
	).toEqual([]);
	trashedRids.delete(workspace.rid);
	expect(after.displayMetadata.enableDarkMode).toBe(true);
	expect(
		await (
			await request("GET", "/configuration/organization-display-metadata")
		).json(),
	).toEqual(after.displayMetadata);

	await request("POST", `/configuration/workspace/${workspace.rid}/delete`);
	const cleaned = (
		await (await request("GET", "/configuration/organizations")).json()
	).configurations[org.rid];
	expect(cleaned.workspaces).toEqual([]);
});

test("trashResources mutation trashes a carbon workspace", async () => {
	const url = new URL(
		"http://localhost/carbon-server/api/configuration/workspacesV2/create",
	);
	const response = await carbon.handle({
		req: new Request(url),
		url,
		path: url.pathname,
		method: "POST",
		body: async () => ({ displayMetadata: { title: "Trash mutation" } }),
	});
	const { workspace } = await (response as Response).json();
	const data = resolveQuery(
		"mutation TrashCarbonWorkspaceMutation($rid: RID!) { trashResources(rids: [$rid]) { rid trashedStatus _id } }",
		{ rid: workspace.rid },
	) as { trashResources: { rid: string; trashedStatus: string }[] };
	expect(data.trashResources[0]).toMatchObject({
		rid: workspace.rid,
		trashedStatus: "DIRECTLY_TRASHED",
	});
	expect(trashedRids.has(workspace.rid)).toBe(true);
	trashedRids.delete(workspace.rid);
});

const carbonCall = async (method: string, suffix: string, value?: unknown) => {
	const url = new URL(`http://localhost/carbon-server/api${suffix}`);
	const response = await carbon.handle({
		req: new Request(url),
		url,
		path: url.pathname,
		method,
		body: async () => value ?? {},
	});
	if (!response) throw new Error(`Unhandled ${suffix}`);
	return response;
};

test("carbon chooser lists stored workspaces with their published display metadata", async () => {
	const homeRid = "ri.carbon.main.workspace.home";
	const displayMetadata = {
		title: `Chooser ${crypto.randomUUID().slice(0, 8)}`,
		description: "Published chooser description",
	};
	const { workspace } = await (
		await carbonCall("POST", "/configuration/workspacesV2/create", {
			displayMetadata,
		})
	).json();
	const rid = workspace.rid as string;
	try {
		const draft = await carbonCall(
			"POST",
			`/configuration/workspaceV2/${rid}/update`,
			{
				expectedCurrentVersion: 1,
				displayMetadata: { title: "Unpublished rename" },
				versionMetadata: { isMarkedAsPublished: false },
			},
		);
		expect(draft.status).toBe(200);
		const session = await (
			await carbonCall("GET", "/configuration/config-for-carbon-sessionV2")
		).json();
		expect(session.allAvailableWorkspaces).toContain(homeRid);
		expect(session.allAvailableWorkspaces).toContain(rid);
		const { workspaces } = await (
			await carbonCall("POST", "/configuration/workspaces/metadatas", {
				workspaces: session.allAvailableWorkspaces.map((rid: string) => ({
					rid,
					version: { type: "latestPublished", latestPublished: {} },
				})),
			})
		).json();
		expect(workspaces[homeRid].displayMetadata.title).toBe("Home");
		expect(workspaces[rid]).toMatchObject({
			displayMetadata,
			versionMetadata: { version: 1, isMarkedAsPublished: true },
		});
	} finally {
		await carbonCall("POST", `/configuration/workspace/${rid}/delete`);
	}
});

test("carbon serves organization configuration and editors", async () => {
	const config = await (
		await carbonCall("GET", "/configuration/organization-configuration")
	).json();
	const listed = (
		await (await carbonCall("GET", "/configuration/organizations")).json()
	).configurations[org.rid];
	expect(config).toEqual(listed);
	const editorsPath = `/configuration/organization/${org.rid}/editors`;
	expect(await (await carbonCall("GET", editorsPath)).json()).toEqual({
		groupsWhoAreEditors: [],
	});
	expect(
		(
			await carbonCall("POST", `${editorsPath}/update`, {
				groupsWhoAreEditors: ["g1", "g2", "g1"],
			})
		).status,
	).toBe(200);
	expect(await (await carbonCall("GET", editorsPath)).json()).toEqual({
		groupsWhoAreEditors: ["g1", "g2"],
	});
	expect(
		(
			await carbonCall("POST", `${editorsPath}/update`, {
				groupsWhoAreEditors: "x",
			})
		).status,
	).toBe(400);
	expect(
		(await carbonCall("GET", "/configuration/organization/other/editors"))
			.status,
	).toBe(404);
	await carbonCall("POST", `${editorsPath}/update`, {
		groupsWhoAreEditors: [],
	});
});

test("carbon loads the latest internal homepage configuration", async () => {
	const { workspace } = await (
		await carbonCall("POST", "/configuration/workspacesV2/create", {
			displayMetadata: { title: "Homepage lookup" },
		})
	).json();
	const path = `/configuration/workspaceV2/loadLatestInternalHomepageConfiguration/${workspace.rid}`;
	const first = await (await carbonCall("GET", path)).json();
	expect(first.homePageConfiguration.columns).toHaveLength(3);
	const moduleHome = {
		type: "moduleHomePage",
		moduleHomePage: { moduleRid: "ri.workshop.main.module.x" },
	};
	await carbonCall("POST", `/configuration/workspaceV2/${workspace.rid}/update`, {
		expectedCurrentVersion: 1,
		configuration: { ...workspace.configuration, homePage: moduleHome },
		displayMetadata: { title: "Homepage lookup" },
		versionMetadata: { isMarkedAsPublished: true },
	});
	const after = await (await carbonCall("GET", path)).json();
	expect(after).toEqual(first);
	expect(
		(
			await carbonCall(
				"GET",
				"/configuration/workspaceV2/loadLatestInternalHomepageConfiguration/ri.carbon.main.workspace.nope",
			)
		).status,
	).toBe(404);
	await carbonCall("POST", `/configuration/workspace/${workspace.rid}/delete`);
});
