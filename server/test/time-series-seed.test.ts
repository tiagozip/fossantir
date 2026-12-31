import { expect, test } from "bun:test";
import { linkTypeDefs } from "../lib/store";
import { registerExtraSeed } from "../lib/seed-extra";
import type { Ctx } from "../router";
import channelService from "../services/channel-service";
import { dispatch, loadServices } from "../router";
import ontology from "../services/ontology-metadata";

registerExtraSeed();

const call = async (
	service: typeof channelService | typeof ontology,
	prefix: string,
	method: string,
	path: string,
	body?: unknown,
	query: [string, string][] = [],
) => {
	const url = new URL(`http://localhost${prefix}${path}`);
	for (const [key, value] of query) url.searchParams.append(key, value);
	const ctx: Ctx = {
		path: url.pathname,
		url,
		method,
		req: new Request(url, { method }),
		body: async () => body,
	};
	const response = await service.handle(ctx);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

const channel = (
	method: string,
	path: string,
	body?: unknown,
	q?: [string, string][],
) => call(channelService, "/channel-service/api", method, path, body, q);

const typeRid = (id: string) => `ri.ontology.main.object-type.${id}`;
const customerId = (pk: number) =>
	`ri.phonograph2-objects.main.object.customers.${pk}`;

const classes = (name: string) => [{ kind: "timeseries", name }];

const configureEventsSeries = async () => {
	const link = linkTypeDefs.find((item) => item.id === "customer-events");
	if (link)
		link.metadata.oneTypeClasses = JSON.stringify([
			{ kind: "hierarchy", name: "parent" },
		]);
	const response = await call(
		ontology,
		"/ontology-metadata/api",
		"POST",
		"/ontology/v2/modify",
		{
			objectTypes: {
				events: {
					type: "update",
					update: {
						objectType: {
							id: "events",
							propertyTypes: {
								event_id: {
									id: "event_id",
									typeClasses: classes("timeseries_id"),
								},
								customer_id: {
									id: "customer_id",
									typeClasses: classes("timeseries_root_object_id"),
								},
								event_type: {
									id: "event_type",
									typeClasses: classes("timeseries_measure"),
								},
							},
						},
					},
				},
			},
		},
	);
	expect(response.status).toBe(200);
};

test("seeded customers expose their events as series channels", async () => {
	await configureEventsSeries();
	const response = await channel("GET", "/metadata/v1/channels", undefined, [
		["rootObjectTypeIds", "customers"],
	]);
	const { channelsByRootObjectType } = await response.json();
	const seriesChannels = channelsByRootObjectType.customers.channels
		.filter((item: { type: string }) => item.type === "series")
		.map((item: { series: { channelId: string } }) => item.series.channelId);
	expect(seriesChannels).toContain("page_view");
	expect(seriesChannels).toContain("purchase");
});

test("seeded event series resolve to the owning event objects", async () => {
	await configureEventsSeries();
	const response = await channel("POST", "/resolution/v2/objects", {
		channelIds: ["page_view", "search", "purchase"],
		rootObjectIds: [customerId(1), customerId(3)],
	});
	const { resolutions } = await response.json();
	const seriesId = (root: string, channel: string) =>
		resolutions[root]?.[channel]?.seriesChannelResolutionV2
			?.resolutionInformation?.legacySeriesChannelResolution?.seriesId;
	expect(seriesId(customerId(1), "page_view")).toBe("1");
	expect(seriesId(customerId(1), "search")).toBe("2");
	expect(seriesId(customerId(3), "purchase")).toBe("7");
	expect(resolutions[customerId(1)].purchase).toBeUndefined();
});

test("seeded series map back to their root customer", async () => {
	await configureEventsSeries();
	const response = await channel(
		"POST",
		"/resolution/v2/root-objects-from-series",
		{
			seriesObjectsMap: {
				a: {
					objectTypeRid: typeRid("events"),
					objectPrimaryKey: {
						"ri.ontology.main.property.events.event_id": {
							type: "integer",
							integer: 7,
						},
					},
				},
			},
		},
	);
	const { seriesToRootObjects } = await response.json();
	expect(seriesToRootObjects.a[0].channel).toBe("purchase");
	expect(
		seriesToRootObjects.a[0].rootObjectId.objectPrimaryKey[
			"ri.ontology.main.property.customers.customer_id"
		].integer,
	).toBe(3);
});

test("ai-fde v1 root objects from series resolves a seeded series and an unknown series", async () => {
	await configureEventsSeries();
	const url = new URL("http://localhost/ai-fde/api/resolution/v1/root-objects-from-series");
	await loadServices();
	const body = {
			seriesObjectsMap: {
				known: {
					objectTypeRid: typeRid("events"),
					objectPrimaryKey: {
						"ri.ontology.main.property.events.event_id": { type: "integer", integer: 2 },
					},
				},
				missing: {
					objectTypeRid: typeRid("events"),
					objectPrimaryKey: {
						"ri.ontology.main.property.events.event_id": { type: "integer", integer: 999 },
					},
				},
			},
	};
	const response = await dispatch(new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), url, url.pathname);
	expect(response?.status).toBe(200);
	if (!response) throw new Error("missing series response");
	const { seriesToRootObjects } = await response.json();
	expect(seriesToRootObjects.known[0].channel).toBe("search");
	expect(
		seriesToRootObjects.known[0].rootObjectId.objectPrimaryKey[
			"ri.ontology.main.property.customers.customer_id"
		].integer,
	).toBe(1);
	expect(seriesToRootObjects.missing).toEqual([]);
});
