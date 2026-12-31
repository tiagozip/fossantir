import { expect, test } from "bun:test";
import service from "../services/object-view-editor";

const call = async (fullPath: string, value: unknown = {}, method = "POST") => {
	const url = new URL(`http://localhost${fullPath}`);
	const response = await service.handle({
		url,
		path: url.pathname,
		method,
		req: new Request(url, { method }),
		body: async () => value,
	});
	if (!response) throw new Error(`Unhandled route ${fullPath}`);
	return response;
};

test("editor permissions, configuration versions, publishing and rebase", async () => {
	const suffix = crypto.randomUUID().slice(0, 8);
	const v1Type = `item-${suffix}`;
	const v2Type = `asset-${suffix}`;
	const v2Rid = `ri.ontology.main.object-type.${v2Type}`;
	const viewRid = `ri.object-view.main.object-view.${v2Type}`;
	const branchRid = `ri.branch.main.branch.${suffix}`;
	for (const typeId of ["customers", "orders"]) {
		const response = await call(
			`/hubble-server/api/object-views/v8/configuration/v2/ri.ontology.main.object-type.${typeId}/load-config`,
		);
		const { config } = await response.json();
		expect(config.versionMetadata.version).toBe(1);
		expect(
			config.configuration.tabs[0].metadata.profileAssociations,
		).toBeUndefined();
		const section =
			config.configuration.tabs[0].content.sectionList.sections[0];
		expect(section.sectionType).toBe("hubble-graph-plugin");
		expect(section.config.paths).toEqual(
			typeId === "customers"
				? [
						[{ linkTypeId: "customer-orders", linkDirection: "forward" }],
						[{ linkTypeId: "customer-events", linkDirection: "forward" }],
					]
				: [
						[{ linkTypeId: "customer-orders", linkDirection: "reverse" }],
						[{ linkTypeId: "product-orders", linkDirection: "reverse" }],
					],
		);
	}
	const profiles = await call("/hubble-server/api/object-views/profiles", {}, "GET");
	expect((await profiles.json())[0].groupId).toBe("fossantir-analysts");
	const permissions = await call("/hubble-server/api/object-views/v8/configuration/has-permissions", {
		hasEditPermission: ["customers", "missing"],
		hasPublishPermission: ["orders"],
	});
	expect(await permissions.json()).toEqual({
		hasEditPermission: { customers: true, missing: false },
		hasPublishPermission: { orders: true },
	});

	await call(`/hubble-server/api/object-views/v8/configuration/${v1Type}/publish-by-default`, false, "PUT");
	const v1Config = {
		tabs: [{ id: "main", metadata: { title: "Main" }, content: { type: "sectionList", sectionList: { sections: [] } } }],
		panels: [],
		objectSetPanels: [],
		fullWidthView: true,
	};
	const v1Stored = await call(
		`/hubble-server/api/object-views/v8/configuration/${v1Type}/store-config`,
		{ config: v1Config, parent: 0, description: "initial v1" },
		"PUT",
	);
	expect((await v1Stored.json()).success.versionMetadata.version).toBe(1);
	expect(
		(await (await call(`/hubble-server/api/object-views/v8/configuration/${v1Type}/load-manifest`, { publishedOnly: true })).json()).manifestPage.entries,
	).toEqual([]);
	expect(
		(await call(`/hubble-server/api/object-views/v8/configuration/${v1Type}/1/description`, { description: "updated v1" }, "PUT")).status,
	).toBe(204);
	expect(
		(await call(`/hubble-server/api/object-views/v8/configuration/${v1Type}/1/publish`, {}, "PUT")).status,
	).toBe(204);
	const v1AtVersion = await (
		await call(`/hubble-server/api/object-views/v8/configuration/${v1Type}/1/load-config`)
	).json();
	expect(v1AtVersion.config.description).toBe("updated v1");
	expect(v1AtVersion.config.publishMetadata.isRepublished).toBe(false);
	const v1Manifest = await (
		await call(`/hubble-server/api/object-views/v8/configuration/${v1Type}/load-manifest`, { publishedOnly: true })
	).json();
	expect(v1Manifest.manifestPage.entries).toHaveLength(1);

	await call(`/hubble-server/api/object-views/v8/configuration/v2/${v2Rid}/publish-by-default`, false, "PUT");
	const tabResponse = await call(
		`/hubble-server/api/object-views/v8/configuration/${v2Rid}/new-workshop-backed-tab?branchRid=${encodeURIComponent(branchRid)}`,
		{},
		"PUT",
	);
	const tab = await tabResponse.json();
	expect(tab.content.module.moduleRid).toStartWith("ri.workshop.main.module.");

	const config = {
		tabs: [tab],
		panels: [],
		objectSetPanels: [],
		fullWidthView: true,
	};
	const stored = await call(
		`/hubble-server/api/object-views/v8/configuration/v2/${v2Rid}/store-config`,
		{ config, parent: 0, description: "wide view" },
		"PUT",
	);
	expect((await stored.json()).success.versionMetadata.version).toBe(1);
	const stale = await call(
		`/hubble-server/api/object-views/v8/configuration/v2/${v2Rid}/compute-conflict`,
		{ latestKnownHistoryVersion: 0, editedConfig: config },
		"POST",
	);
	expect(stale.status).toBe(200);
	expect((await stale.json()).type).toBe("withChanges");
	expect(
		(await call(`/hubble-server/api/object-views/v8/configuration/v2/${v2Rid}/1/description`, { description: "wide view v2" }, "PUT")).status,
	).toBe(204);
	const loaded = await call(`/hubble-server/api/object-views/v8/configuration/v2/${v2Rid}/1/load-config`);
	expect((await loaded.json()).config.description).toBe("wide view v2");
	const saved = await call(`/hubble-server/api/object-views/v8/configuration/v2/${v2Rid}/load-latest-saved-config`);
	expect((await saved.json()).config.configuration).toEqual(config);
	const draftOnly = await call(`/hubble-server/api/object-views/v8/configuration/v2/${v2Rid}/load-config`);
	expect((await draftOnly.json()).config.configuration.tabs).toEqual([]);
	const unpublished = await call(`/hubble-server/api/object-views/v8/configuration/v2/${v2Rid}/load-manifest`, {
		publishedOnly: true,
	});
	expect((await unpublished.json()).manifestPage.entries).toEqual([]);
	await call(`/hubble-server/api/object-views/v8/configuration/v2/${v2Rid}/1/publish`, {}, "PUT");
	for (const route of ["load-config", "load-conf"]) {
		const live = await call(`/hubble-server/api/object-views/v8/configuration/v2/${v2Rid}/${route}`);
		expect((await live.json()).config.configuration).toEqual(config);
	}
	const published = await call(`/hubble-server/api/object-views/v8/configuration/v2/${v2Rid}/load-manifest`, {
		publishedOnly: true,
	});
	expect(
		(await published.json()).manifestPage.entries[0].objectViewManifest
			.versionMetadata.userId,
	).toBeTruthy();

	const latestV3 = await (
		await call(`/hubble-server/api/object-views/v8/configuration/v3/${viewRid}/load-latest-config`, {})
	).json();
	expect(latestV3.config.versionMetadata.version).toBe(1);
	expect(latestV3.config.configuration).toEqual(config);

	const branchModules = await (
		await call(`/hubble-server/api/object-views/v8/configuration/v3/${viewRid}/managed-modules-on-branch`, { branchRid })
	).json();
	expect(branchModules.map((entry: { rid: string }) => entry.rid)).toEqual([tab.content.module.moduleRid]);
	const otherModules = await (
		await call(`/hubble-server/api/object-views/v8/configuration/v3/ri.object-view.main.object-view.${v1Type}/managed-modules-on-branch`, { branchRid })
	).json();
	expect(otherModules).toEqual([]);

	const staleRebase = await call(
		`/hubble-server/api/object-views/v8/configuration/${v2Rid}/rebase/${branchRid}`,
		{ expectedVersionOnMain: 0, config },
		"PUT",
	);
	expect(staleRebase.status).toBe(409);
	const rebasedConfig = { ...config, fullWidthView: false };
	const rebased = await call(
		`/hubble-server/api/object-views/v8/configuration/${v2Rid}/rebase/${branchRid}`,
		{ expectedVersionOnMain: 1, config: rebasedConfig },
		"PUT",
	);
	expect(await rebased.json()).toEqual({ version: 1 });
	const rebasedBranchLatest = await (
		await call(`/hubble-server/api/object-views/v8/configuration/v3/${viewRid}/load-latest-config`, { branchRid })
	).json();
	expect(rebasedBranchLatest.config.parent).toBe(1);
	expect(rebasedBranchLatest.config.configuration.fullWidthView).toBe(false);

	const versions = await (
		await call("/hubble-server/api/object-views/v8/configuration/get-latest-version", {
			objectTypeRids: [v2Rid, `ri.ontology.main.object-type.${v1Type}`],
		})
	).json();
	expect(versions).toEqual({
		[v2Rid]: 1,
		[`ri.ontology.main.object-type.${v1Type}`]: 1,
	});

	const invalid = await call(
		`/hubble-server/api/object-views/v8/configuration/v2/${v2Rid}/store-config`,
		{ config: {}, parent: 1 },
		"PUT",
	);
	expect(invalid.status).toBe(400);
});
