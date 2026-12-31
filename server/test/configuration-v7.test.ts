import { expect, test } from "bun:test";
import { userContext } from "../lib/current-user";
import { registerExtraSeed } from "../lib/seed-extra";
import service from "../services/object-view-editor";

const call = async (method: string, path: string, value?: unknown) => {
	const url = new URL(`http://localhost/hubble-server/api${path}`);
	const response = await service.handle({
		url,
		path: url.pathname,
		method,
		req: new Request(url, { method }),
		body: async () => value ?? {},
	});
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

const config = (tabs: Record<string, unknown>[], fullWidthView = false) => ({
	fullWidthView,
	tabs,
	panels: [],
	objectSetPanels: [],
});
const id = `v7-${crypto.randomUUID()}`;
const rid = `ri.ontology.main.object-type.${id}-rid`;
const paths = [
	{
		store: `/object-views/v7/configuration/${id}/store-config`,
		load: `/object-views/v7/configuration/${id}/load-config`,
		manifest: `/object-views/v7/configuration/${id}/load-manifest`,
		defaults: `/object-views/v7/configuration/${id}/publish-by-default`,
		conflict: `/object-views/v7/configuration/${id}/compute-conflict`,
		loadVersion: (version: number) => `/object-views/v7/configuration/${id}/${version}/load-config`,
		description: (version: number) => `/object-views/v7/configuration/${id}/${version}/description`,
		publish: (version: number) => `/object-views/v7/configuration/${id}/${version}/publish`,
	},
	{
		store: `/object-views/v7/configuration/v2/${rid}/store-config`,
		load: `/object-views/v7/configuration/v2/${rid}/load-config`,
		manifest: `/object-views/v7/configuration/v2/${rid}/load-manifest`,
		defaults: `/object-views/v7/configuration/v2/${rid}/publish-by-default`,
		conflict: `/object-views/v7/configuration/v2/${rid}/compute-conflict`,
		loadVersion: (version: number) => `/object-views/v7/configuration/v2/${rid}/${version}/load-config`,
		description: (version: number) => `/object-views/v7/configuration/v2/${rid}/${version}/description`,
		publish: (version: number) => `/object-views/v7/configuration/v2/${rid}/${version}/publish`,
	},
];

for (const [index, route] of paths.entries()) {
	test(`v7 ${index === 0 ? "id" : "rid"} configurations persist, publish, paginate and merge`, async () => {
		const baseTab = { id: `base-${index}`, title: "Base", sections: [] };
		const latestTab = { id: `latest-${index}`, title: "Latest", sections: [] };
		const editedTab = { id: `edited-${index}`, title: "Edited", sections: [] };
		const first = config([baseTab]);
		const latest = config([baseTab, latestTab]);
		const edited = config([editedTab], true);
		expect((await call("PUT", route.defaults, false)).status).toBe(200);
		if (index === 1) expect(await (await call("GET", route.defaults)).json()).toBe(false);
		const saved = await call("PUT", route.store, { config: first, description: "first" });
		expect(saved.status).toBe(200);
		const version = (await saved.json()).success.versionMetadata.version;
		expect(version).toBe(1);
		const next = await call("PUT", route.store, { config: latest, parent: version });
		expect((await next.json()).success.versionMetadata.version).toBe(version + 1);
		const latestSaved = await call("POST", route.load.replace(/load-config$/, "load-latest-saved-config"), {});
		expect((await latestSaved.json()).config.configuration).toEqual(latest);
		expect((await (await call("POST", route.load, {})).json()).config.configuration.tabs).toEqual([]);
		const old = await call("POST", route.loadVersion(version));
		expect((await old.json()).config.configuration).toEqual(first);
		expect((await call("PUT", route.description(version), { description: "revised" })).status).toBe(204);
		expect((await (await call("POST", route.loadVersion(version))).json()).config.description).toBe("revised");
		const unpublished = await call("POST", route.manifest, { publishedOnly: true });
		expect((await unpublished.json()).manifestPage.entries).toEqual([]);
		expect((await call("PUT", route.publish(version))).status).toBe(204);
		const published = await call("POST", route.manifest, { publishedOnly: true });
		const publishedEntries = (await published.json()).manifestPage.entries;
		expect(publishedEntries).toHaveLength(1);
		expect(publishedEntries[0].objectViewManifest.description).toBe("revised");
		const page1 = (await (await call("POST", route.manifest, { pageSize: 1 })).json()).manifestPage;
		expect(page1.entries[0].objectViewManifest.versionMetadata.version).toBe(version + 1);
		const page2 = (await (await call("POST", route.manifest, { pageSize: 1, pagingToken: page1.nextPageToken })).json()).manifestPage;
		expect(page2.entries[0].objectViewManifest.versionMetadata.version).toBe(version);
		const unchanged = await call("POST", route.conflict, { originalConfig: first, editedConfig: edited, latestKnownHistoryVersion: version + 1 });
		const update = (await unchanged.json()).withoutChanges.configUpdate;
		expect(update.fullWidthView).toBe(true);
		expect(update.tabs.remove).toEqual([baseTab.id]);
		expect(update.tabs.add[0].tab).toEqual(editedTab);
		const stale = await call("POST", route.conflict, { originalConfig: first, editedConfig: edited, latestKnownHistoryVersion: version });
		const body = await stale.json();
		expect(body.type).toBe("withChanges");
		expect(body.withChanges.latestConfig).toEqual(latest);
		expect(body.withChanges.mergedConfig.tabs.map((tab: { id: string }) => tab.id)).toEqual([latestTab.id, editedTab.id]);
		expect(body.withChanges.fromOriginalToLatestConfigDiff.tabs.add[0].tab).toEqual(latestTab);
		expect(body.withChanges.configUpdate.tabs.remove).toEqual([baseTab.id]);
		expect(body.withChanges.versionMetadata.version).toBe(version + 1);
		const changedTab = { ...baseTab, title: "Changed", sections: [{ id: "section", sectionType: "text", config: { text: "hello" } }] };
		const updated = await call("POST", route.conflict, { originalConfig: latest, editedConfig: config([changedTab, latestTab]), latestKnownHistoryVersion: version + 1 });
		const tabUpdate = (await updated.json()).withoutChanges.configUpdate.tabs.update[0];
		expect(tabUpdate.title).toBe("Changed");
		expect(tabUpdate.sections.add[0].section.config.text).toBe("hello");
		expect((await call("PUT", route.defaults, true)).status).toBe(200);
		if (index === 1) expect(await (await call("GET", route.defaults)).json()).toBe(true);
		const automatic = await call("PUT", route.store, { config: edited, parent: version + 1 });
		const autoVersion = (await automatic.json()).success.versionMetadata.version;
		const automaticManifest = (await (await call("POST", route.manifest, { publishedOnly: true })).json()).manifestPage;
		expect(automaticManifest.entries[0].objectViewManifest.versionMetadata.version).toBe(autoVersion);
		expect(automaticManifest.entries[0].objectViewManifest.publishMetadata.isRepublished).toBe(false);
	});
}

test("v7 permissions use ontology type ids and resource grants", async () => {
	registerExtraSeed();
	const path = "/object-views/v7/configuration/v2/has-permissions";
	const customer = "ri.ontology.main.object-type.customers";
	const missing = "ri.ontology.main.object-type.missing";
	const request = { hasEditPermission: [customer, missing], hasPublishPermission: ["orders", missing] };
	const admin = await call("POST", path, request);
	expect(await admin.json()).toEqual({
		hasEditPermission: { [customer]: true, [missing]: false },
		hasPublishPermission: { orders: true, [missing]: false },
	});
	const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "true";
	try {
		const denied = await userContext.run({ id: "no-grants", username: "none", displayName: "None", email: "", isAdmin: false }, () => call("POST", path, request));
		const body = await denied.json();
		expect(body.hasEditPermission[customer]).toBe(false);
		expect(body.hasPublishPermission.orders).toBe(false);
	} finally {
		if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
		else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
	}
});
