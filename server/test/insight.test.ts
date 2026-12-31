import { expect, test } from "bun:test";
import { fallbackUser, userContext } from "../lib/current-user";
import { registerExtraSeed } from "../lib/seed-extra";
import type { Service } from "../router";
import graphql from "../services/graphql-gateway";
import insight from "../services/insight";
import objects from "../services/object-set-service";

registerExtraSeed();
const call = async (
	service: Service,
	path: string,
	payload: unknown,
	method = "POST",
) => {
	const req = new Request(`http://localhost${path}`, { method });
	const response = await service.handle({
		req,
		url: new URL(req.url),
		path,
		method,
		body: async () => payload,
	});
	expect(response).toBeDefined();
	return response as Response;
};
const customers = { type: "base", base: { objectTypeId: "customers" } };

test("insight resolves object and interface quick starts independently", async () => {
	const response = await call(graphql, "/graphql-gateway/api/bulk", {
		requests: [
			{
				hash: "497f00110122147a5475f4fb519dd85001701e29e76ee37d642027956ead3792",
				name: "QuickStartBrowseQuery",
				variables: { pageSize: 30, statuses: ["ACTIVE"], ontologyRids: [] },
			},
			{
				hash: "d8bf8c37789e10a9d1ae62bb53a17270b7eddb75399d77afa86fc96721f82609",
				name: "QuickStartBrowseQuery",
				variables: { pageSize: 30, clauses: [], ontologyRids: [] },
			},
		],
	});
	const results = (await response.text())
		.trim()
		.split("\n\n")
		.map((line) => JSON.parse(line.slice(5)).data);
	expect(
		results[0].objectTypesV2.values.map(
			(entry: { objectType: { latest: { displayName: string } } }) =>
				entry.objectType.latest.displayName,
		),
	).toContain("Customer");
	expect(results[1].ontologyInterfaces.values).toEqual([]);
});

test("insight counts segments and filters customer text", async () => {
	const response = await call(
		objects,
		"/object-set-service/api/aggregate-v2",
		{
			objectSet: customers,
			aggregation: {
				metrics: {},
				subAggregations: {
					segments: {
						dimension: {
							type: "propertyValue",
							propertyValue: {
								propertyIdentifier: {
									type: "propertyId",
									propertyId: "segment",
								},
							},
						},
						metrics: { count: { type: "count", count: {} } },
						subAggregations: {},
					},
				},
			},
		},
		"PUT",
	);
	const buckets = (await response.json()).result.subAggregations.segments;
	expect(buckets.resultAccuracy.type).toBe("accurate");
	expect(
		Object.fromEntries(
			buckets.buckets.simpleKeyBuckets.map(
				(bucket: { key: string; metrics: { count: { double: number } } }) => [
					bucket.key,
					bucket.metrics.count.double,
				],
			),
		),
	).toEqual({ consumer: 8, smb: 4, enterprise: 3 });
	const filtered = await call(
		objects,
		"/object-set-service/api/objectSets/objects/top/initial",
		{
			objectSet: {
				type: "filtered",
				filtered: {
					objectSet: customers,
					filter: { type: "multiMatch", multiMatch: { query: "maya" } },
				},
			},
		},
		"PUT",
	);
	const data = await filtered.json();
	expect(data.totalResults).toBe(1);
	expect(
		data.results[0].properties["ri.ontology.main.property.customers.name"]
			.string,
	).toBe("Maya Okafor");
});

test("insight saves and reopens workbook paths with version checks", async () => {
	const temporary = await (
		await call(objects, "/object-set-service/api/objectSets/temporary", {
			objectSet: customers,
		})
	).json();
	const tab = {
		workbookTabId: "customers",
		name: "Customer path",
		analysis: { analysisSteps: [] },
		objectSetRid: {
			type: "objectSetRid",
			objectSetRid: temporary.objectSetRid,
		},
	};
	const created = await (
		await call(insight, "/hubble-server/api/insight/workbook/create", {
			parentRid: "ri.compass.main.folder.proj-demo",
			name: "Customer test",
			workbook: { analysisTabs: [tab] },
		})
	).json();
	expect(created.workbook.currentVersion).toBe(0);
	const path = `/hubble-server/api/insight/workbook/${created.workbookRid}`;
	expect(
		(await (await call(insight, path, {})).json()).workbook.analyses,
	).toEqual([tab]);
	const loaded = await (
		await call(
			objects,
			`/object-set-service/api/objectSets/${temporary.objectSetRid}`,
			{},
			"GET",
		)
	).json();
	expect(loaded.objectSet.objectSet).toEqual(customers);
	const update = {
		parentWorkbookVersion: 0,
		newWorkbookVersion: 1,
		workbookTabUpdates: [{ tabId: "customers", nameUpdate: "Renamed" }],
	};
	expect(
		(await (await call(insight, `/hubble-server/api/insight/workbook/${created.workbookRid}/update`, update)).json()).workbook
			.analyses[0].name,
	).toBe("Renamed");
	expect((await call(insight, `/hubble-server/api/insight/workbook/${created.workbookRid}/update`, update)).status).toBe(409);
});

test("insight publishes workbooks and queries version history", async () => {
	const created = await (
		await call(insight, "/hubble-server/api/insight/workbook/create", {
			parentRid: "ri.compass.main.folder.proj-demo",
			name: "Publish test",
			workbook: { analysisTabs: [{ workbookTabId: "tab-1", name: "Initial", analysis: { analysisSteps: [] }, objectSetRid: { type: "objectSetRid", objectSetRid: "ri.hubble.main.object-set.1" } }] },
		})
	).json();
	const path = `/hubble-server/api/insight/workbook/${created.workbookRid}`;
	await call(insight, `/hubble-server/api/insight/workbook/${created.workbookRid}/update`, {
		parentWorkbookVersion: 0,
		newWorkbookVersion: 1,
		workbookTabUpdates: [{ tabId: "tab-1", nameUpdate: "Edited" }],
	});
	const published = await (await call(insight, `${path}/publish`, {})).json();
	expect(published.publishedVersion).toBe(1);
	const versions = await (await call(insight, `/hubble-server/api/insight/workbook/${created.workbookRid}/versions`, {}, "GET")).json();
	expect(versions.versions.map((v: { version: number; workbook: { analyses: { name: string }[] } }) => [v.version, v.workbook.analyses[0].name])).toEqual([
		[1, "Edited"],
		[0, "Initial"],
	]);
});

test("insight layouts create, load, update, and defaults", async () => {
	const created = await (
		await call(insight, "/hubble-server/api/insight/layout/create", {
			name: "My Layout",
			layoutConfig: {},
		})
	).json();
	expect(created.rid).toStartWith("ri.hubble.main.insight-layout.");
	
	const loaded = await (
		await call(insight, "/hubble-server/api/insight/layout/load", {
			layoutRid: created.rid,
		})
	).json();
	expect(loaded.name).toBe("My Layout");
	
	const updated = await (
		await call(insight, "/hubble-server/api/insight/layout/update", {
			layoutRid: created.rid,
			name: "Updated Layout",
		}, "PUT")
	).json();
	expect(updated.name).toBe("Updated Layout");

});

test("insight prefers a caller's default for the requested scope and falls back to the global default", async () => {
	const scope = {
		objectTypeRids: [`ri.ontology.main.object-type.${crypto.randomUUID()}`, "ri.ontology.main.object-type.sample"],
		interfaceTypeRids: ["ri.ontology.main.interface-type.sample"],
	};
	const create = (name: string, flags: Record<string, boolean>) =>
		call(insight, "/hubble-server/api/insight/layout/create", { name, ...flags, layout: { ...scope, initialTab: "TABLE" } });
	const global = await (await create("Global layout", { shouldSetAsGlobalDefault: true })).json();
	const mine = await (await create("My layout", { shouldSetAsUserDefault: true })).json();
	const defaults = async (request: unknown) => {
		const response = await call(insight, "/hubble-server/api/insight/layout/load-defaults", request);
		expect(response.status).toBe(200);
		return response.json();
	};
	expect(await defaults({ ...scope, objectTypeRids: [...scope.objectTypeRids].reverse() })).toMatchObject({
		userDefaultRid: mine.insightLayoutRid,
		globalDefaultRid: global.insightLayoutRid,
		layoutToUse: { insightLayoutRid: mine.insightLayoutRid, name: "My layout", layout: { initialTab: "TABLE" } },
	});
	const other = await userContext.run({ ...fallbackUser, id: "another-layout-reader" }, () => defaults(scope));
	expect(other.userDefaultRid).toBeNull();
	expect(other.layoutToUse.insightLayoutRid).toBe(global.insightLayoutRid);
	await call(insight, "/hubble-server/api/insight/layout/update", {
		insightLayoutRid: mine.insightLayoutRid,
		shouldSetAsUserDefault: false,
	}, "PUT");
	expect((await defaults(scope)).layoutToUse.insightLayoutRid).toBe(global.insightLayoutRid);
	expect(await defaults({ ...scope, interfaceTypeRids: [] })).toEqual({
		userDefaultRid: null,
		globalDefaultRid: null,
		layoutToUse: null,
	});
});

test("insight relates object sets to their primary workbooks", async () => {
	const objectSetRid = `ri.hubble.main.object-set.${crypto.randomUUID()}`;
	const tab = {
		workbookTabId: "related",
		name: "Related path",
		analysis: { analysisSteps: [] },
		objectSetRid: { type: "objectSetRid", objectSetRid },
	};
	const created = await (
		await call(insight, "/hubble-server/api/insight/workbook/create", {
			parentRid: "ri.compass.main.folder.proj-demo",
			name: "Related test",
			workbook: { analysisTabs: [tab] },
		})
	).json();
	const related = await (
		await call(insight, "/hubble-server/api/insight/objectSet/workbooks", {
			objectSetRids: [objectSetRid, "ri.hubble.main.object-set.unrelated"],
		})
	).json();
	expect(
		related.objectSetsToRelatedWorkbooks[objectSetRid].primaryWorkbookRid,
	).toBe(created.workbookRid);
	expect(
		related.objectSetsToRelatedWorkbooks[
			"ri.hubble.main.object-set.unrelated"
		],
	).toBeUndefined();
});
