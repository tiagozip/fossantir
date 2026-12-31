import { expect, test } from "bun:test";
import { completeField, type Field } from "../lib/gql-synth";
import graphql from "../services/graphql-gateway";
import marketplace from "../services/marketplace";
import {
	marketplaceResolvers,
	marketplaceStore,
} from "../services/marketplace-data";

test("marketplace searches filter before counting and pagination", () => {
	const result = marketplaceResolvers.searchMarketplaceProducts({
		pageSize: 1,
	});
	expect(result.values).toHaveLength(1);
	expect(result.aggregates.marketplaceCounts[0].productCount).toBe(2);
	expect(result.nextPageToken).toBe("1");
	const filtered = marketplaceResolvers.searchMarketplaceProducts({
		filter: { clauses: [{ productMetadataQuery: "flight" }] },
	});
	expect(filtered.values.map((product) => product.id)).toEqual([
		"flight-operations",
	]);
	expect(filtered.aggregates.marketplaceCounts[0].productCount).toBe(1);
	expect(
		marketplaceResolvers.searchMarketplaceProducts({
			filter: { clauses: [{ marketplaceRids: ["missing"] }] },
		}).values,
	).toEqual([]);
});

test("product version lists use the versions key consumed by the client", async () => {
	const url = new URL(
		`http://localhost/marketplace/api/installation-app-service/${marketplaceStore.rid}/blockSet/customer-orders`,
	);
	const req = new Request(url, { method: "POST" });
	const response = await marketplace.handle({
		req,
		url,
		path: url.pathname,
		method: req.method,
		body: async () => ({}),
	});
	expect(await response?.json()).toEqual({
		versions: [{ versionId: "customer-orders-1", versionName: "1.0.0" }],
		nextPageToken: null,
	});
});

test("version attachment cookie-auth downloads return image bytes", async () => {
	const url = new URL(
		`http://localhost/marketplace/api/installation-app-service/${marketplaceStore.rid}/blockSet/version/customer-orders-1/attachments/thumbnail/use-cookie-auth`,
	);
	const response = await marketplace.handle({
		req: new Request(url),
		url,
		path: url.pathname,
		method: "GET",
		body: async () => ({}),
	});
	expect(response?.status).toBe(200);
	expect(response?.headers.get("content-type")).toBe("image/png");
	expect((await response?.arrayBuffer())?.byteLength).toBeGreaterThan(0);
});

test("product metadata resolves a packaged version and 404s on unknown ones", async () => {
	const call = (versionId: string) => {
		const url = new URL(
			`http://localhost/marketplace/api/installation-app-service/installable/${marketplaceStore.rid}/product/version/${versionId}/productMetadata`,
		);
		return marketplace.handle({
			req: new Request(url),
			url,
			path: url.pathname,
			method: "GET",
			body: async () => ({}),
		});
	};
	const found = await call("customer-orders-1");
	expect(found?.status).toBe(200);
	expect(await found?.json()).toEqual({
		metadata: {
			productVersionId: "customer-orders-1",
			displayVersion: "1.0.0",
			activeRecalls: {},
			releaseChannels: ["RELEASE"],
		},
	});
	expect((await call("missing-1"))?.status).toBe(404);
});

test("GraphQL preserves null thumbnails and resolver nulls", () => {
	const field: Field = {
		alias: "",
		name: "product",
		selections: [
			{
				alias: "",
				name: "thumbnail",
				selections: [{ alias: "", name: "path" }],
			},
		],
	};
	expect(completeField(field, { thumbnail: null })).toMatchObject({
		thumbnail: null,
	});
	expect(
		completeField(field, { thumbnail: { path: "old" } }, () => null),
	).toMatchObject({ thumbnail: null });
	expect(completeField(field, null)).toBeNull();
});

test("captured store and installation queries resolve through the gateway", async () => {
	const url = new URL("http://localhost/graphql-gateway/api/bulk");
	const req = new Request(url, { method: "POST" });
	const response = await graphql.handle({
		req,
		url,
		path: url.pathname,
		method: req.method,
		body: async () => ({
			requests: [
				{ name: "StoreTableQuery", variables: { pageSize: 1 } },
				{
					name: "InstallationStats",
					variables: { trashedStatus: ["NOT_TRASHED"] },
				},
			],
		}),
	});
	if (!response) throw new Error("GraphQL handler did not respond");
	const events = (await response.text())
		.trim()
		.split("\n\n")
		.map((line) => JSON.parse(line.slice(5)));
	expect(
		events[0].data.searchMarketplaceProducts.aggregates.marketplaceCounts[0]
			.marketplace.metadata.name,
	).toBe("Demo products");
	expect(events[1].data.resourceAggregation.types).toEqual([]);
	expect(
		events[1].data.searchMarketplaceInstallationJobs.totalNumberOfJobs,
	).toBe(0);
});

test("the reference examples remote store resolves and lists example products", () => {
	const store = marketplaceResolvers.remoteMarketplace({
		remoteId: "marketplace-aipnow-product-referenceresources-bundle",
	});
	expect(store?.rid).toBeString();
	expect(
		marketplaceResolvers.remoteMarketplace({ remoteId: "other" }),
	).toBeNull();
	const examples = marketplaceResolvers.searchMarketplaceProducts({
		filter: {
			clauses: [
				{ marketplaceRids: [store?.rid as string] },
				{ productStatus: "INSTALLABLE" },
			],
		},
	});
	expect(examples.values.length).toBeGreaterThanOrEqual(2);
	expect(
		examples.values.every((product) => product.marketplace.rid === store?.rid),
	).toBe(true);
	expect(examples.values[0].attributes.categorizedTagsV2).toBeArray();
	expect(
		examples.values.some((product) =>
			product.attributes.categorizedTagsV2.some(
				({ category, appliedTags }) =>
					category === "SPLASH_PAGE" && appliedTags.includes("workshop"),
			),
		),
	).toBe(true);
});

test("the notepad home finds examples tagged for its splash page", () => {
	const examples = marketplaceResolvers.searchMarketplaceProducts({
		filter: {
			clauses: [
				{
					marketplaceRids: [
						"ri.marketplace.main.marketplace.aipnow-reference-resources",
					],
				},
				{ tags: [{ category: "SPLASH_PAGE", tag: "notepad" }] },
			],
		},
	});
	expect(examples.values.map((product) => product.id)).toEqual([
		"notepad-customer-briefing",
	]);
});

test("a product version points back at its product id", () => {
	const examples = marketplaceResolvers.searchMarketplaceProducts({
		filter: { clauses: [{ productStatus: "INSTALLABLE" }] },
	});
	expect(examples.values.length).toBeGreaterThan(0);
	for (const entry of examples.values)
		expect(entry.latestVersion.product.id).toBe(entry.id);
});

test("the now platform page query returns an array of tags on every product", async () => {
	const url = new URL("http://localhost/graphql-gateway/api/bulk");
	const req = new Request(url, { method: "POST" });
	const response = await graphql.handle({
		req,
		url,
		path: url.pathname,
		method: req.method,
		body: async () => ({
			requests: [
				{
					name: "PlatformPageProductsQuery",
					variables: {
						isLocalStore: false,
						localStoreRid: "ri.compass..resource.dummy",
						remoteStoreId: "marketplace-aipnow-product-referenceresources-bundle",
					},
				},
			],
		}),
	});
	if (!response) throw new Error("GraphQL handler did not respond");
	const events = (await response.text())
		.trim()
		.split("\n\n")
		.map((line) => JSON.parse(line.slice(5)));
	const products: Array<{ attributes: { categorizedTagsV2: unknown } }> = [];
	const walk = (value: unknown) => {
		if (Array.isArray(value)) return value.forEach(walk);
		if (!value || typeof value !== "object") return;
		const record = value as Record<string, unknown>;
		if (record.__typename === "MarketplaceProduct")
			products.push(record as (typeof products)[number]);
		for (const child of Object.values(record)) walk(child);
	};
	for (const event of events) walk(event.data);
	expect(products.length).toBeGreaterThan(0);
	for (const product of products)
		expect(Array.isArray(product.attributes.categorizedTagsV2)).toBe(true);
});
