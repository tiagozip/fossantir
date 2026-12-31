import { expect, test } from "bun:test";
import { kvGet } from "../db";
import {
	createListing,
	marketplaceResolvers,
	marketplaceStore,
	rateListing,
	recordListingInstall,
	recordMarketplaceInstall,
	rateMarketplaceProduct,
	remoteMarketplaceStore,
	searchListings,
	setListingFeatured,
	setMarketplaceProductFeatured,
} from "../services/marketplace-data";

const topics = [
	{ noun: "Orders", description: "Orders and revenue reports", tags: ["finance"] },
	{
		noun: "Flights",
		description: "Flights and airports from the demo ontology",
		tags: ["ops"],
	},
	{
		noun: "Customers",
		description: "Customer accounts and support tickets",
		tags: ["support"],
	},
];

const seed = () => {
	const listings = Array.from({ length: 29 }, (_, index) => {
		const topic = topics[index % 3];
		return createListing(
			marketplaceStore,
			`listing-${index + 1}`,
			`${topic.noun} board ${index + 1}`,
			topic.description,
			topic.tags,
		);
	});
	listings.push(
		createListing(
			marketplaceStore,
			"listing-sales",
			"Sales orders",
			"Pipeline for the sales team",
			["sales"],
		),
	);
	return listings;
};

const named = (listings: ReturnType<typeof seed>, name: string) => {
	const found = listings.find(
		(listing) => listing.latestVersion.about.fallbackTitle === name,
	);
	if (!found) throw new Error(`missing listing ${name}`);
	return found;
};

const titles = (values: ReturnType<typeof seed>) =>
	values.map((listing) => listing.latestVersion.about.fallbackTitle);

test("seeded listings count, facets and status aggregates", () => {
	const listings = seed();
	expect(listings).toHaveLength(30);
	const result = searchListings({}, listings);
	expect(result.totalNumberOfResults).toBe(30);
	expect(result.values).toHaveLength(25);
	expect(result.aggregates.marketplaceCounts).toEqual([
		{ marketplace: marketplaceStore, productCount: 30 },
	]);
	expect(result.aggregates.facets.statuses).toEqual([
		{ status: "INSTALLABLE", count: 30 },
	]);
	const tagCount = (tag: string) =>
		result.aggregates.facets.tags.find((entry) => entry.tag === tag)?.count;
	expect(tagCount("finance")).toBe(10);
	expect(tagCount("ops")).toBe(10);
	expect(tagCount("support")).toBe(9);
	expect(tagCount("sales")).toBe(1);
});

test("text search ranks name and description hits above description-only hits", () => {
	const listings = seed();
	const result = searchListings(
		{ filter: { clauses: [{ productMetadataQuery: "orders" }] }, pageSize: 100 },
		listings,
	);
	expect(result.totalNumberOfResults).toBe(11);
	const names = titles(result.values);
	expect(names.slice(0, 10).every((name) => name.startsWith("Orders board"))).toBe(
		true,
	);
	expect(names[0]).toBe("Orders board 1");
	expect(names[10]).toBe("Sales orders");
});

test("text search requires every token and matches tags", () => {
	const listings = seed();
	const tagged = searchListings(
		{ filter: { clauses: [{ productMetadataQuery: "sales team" }] } },
		listings,
	);
	expect(titles(tagged.values)).toEqual(["Sales orders"]);
	const missing = searchListings(
		{ filter: { clauses: [{ productMetadataQuery: "orders zebra" }] } },
		listings,
	);
	expect(missing.totalNumberOfResults).toBe(0);
	const byTag = searchListings(
		{ filter: { clauses: [{ productMetadataQuery: "support" }] } },
		listings,
	);
	expect(byTag.totalNumberOfResults).toBe(9);
});

test("category tag filters honour the category when one is given", () => {
	const listings = seed();
	const finance = searchListings(
		{
			filter: {
				clauses: [{ tags: [{ category: "SPLASH_PAGE", tag: "finance" }] }],
			},
		},
		listings,
	);
	expect(finance.totalNumberOfResults).toBe(10);
	const wrongCategory = searchListings(
		{ filter: { clauses: [{ tags: [{ category: "OTHER", tag: "finance" }] }] } },
		listings,
	);
	expect(wrongCategory.totalNumberOfResults).toBe(0);
});

test("filter combinations apply AND by default and OR when requested", () => {
	const listings = seed();
	const andClauses = searchListings(
		{
			filter: {
				clauses: [
					{ tags: [{ tag: "finance" }] },
					{ marketplaceRids: [marketplaceStore.rid] },
					{ productStatus: "INSTALLABLE" },
				],
			},
		},
		listings,
	);
	expect(andClauses.totalNumberOfResults).toBe(10);
	const impossible = searchListings(
		{
			filter: {
				clauses: [{ tags: [{ tag: "finance" }] }, { productStatus: ["DEPRECATED"] }],
			},
		},
		listings,
	);
	expect(impossible.totalNumberOfResults).toBe(0);
	const orClauses = searchListings(
		{
			filter: {
				type: "OR",
				clauses: [{ tags: [{ tag: "finance" }] }, { tags: [{ tag: "ops" }] }],
			},
		},
		listings,
	);
	expect(orClauses.totalNumberOfResults).toBe(20);
	const textAndTag = searchListings(
		{
			filter: {
				clauses: [
					{ tags: [{ tag: "finance" }] },
					{ productMetadataQuery: "board 4" },
				],
			},
		},
		listings,
	);
	expect(titles(textAndTag.values)).toEqual(["Orders board 4"]);
});

test("featured flags filter and count", () => {
	const listings = seed();
	setListingFeatured(named(listings, "Orders board 1"), true);
	setListingFeatured(named(listings, "Flights board 2"), true);
	setListingFeatured(named(listings, "Customers board 3"), true);
	const featured = searchListings(
		{ filter: { clauses: [{ isFeatured: true }] } },
		listings,
	);
	expect(featured.totalNumberOfResults).toBe(3);
	expect(featured.aggregates.facets.featuredCount).toBe(3);
	const featuredFinance = searchListings(
		{ filter: { clauses: [{ isFeatured: true }, { tags: [{ tag: "finance" }] }] } },
		listings,
	);
	expect(titles(featuredFinance.values)).toEqual(["Orders board 1"]);
});

test("sorting by popularity, rating and recency with explicit direction", () => {
	const listings = seed();
	const flights2 = named(listings, "Flights board 2");
	const customers3 = named(listings, "Customers board 3");
	recordListingInstall(flights2);
	recordListingInstall(flights2);
	recordListingInstall(flights2);
	recordListingInstall(customers3);
	const popular = searchListings(
		{ sort: { field: "POPULARITY", direction: "DESCENDING" } },
		listings,
	);
	expect(titles(popular.values).slice(0, 2)).toEqual([
		"Flights board 2",
		"Customers board 3",
	]);

	const orders4 = named(listings, "Orders board 4");
	const flights5 = named(listings, "Flights board 5");
	expect(rateListing(orders4, "u1", 3)).toBe(true);
	expect(rateListing(orders4, "u2", 4)).toBe(true);
	expect(rateListing(orders4, "u3", 4)).toBe(true);
	expect(rateListing(flights5, "u1", 5)).toBe(true);
	expect(rateListing(flights5, "u1", 2)).toBe(true);
	expect(rateListing(flights5, "u9", 0)).toBe(false);
	expect(rateListing(flights5, "u9", 6)).toBe(false);
	expect(rateListing(flights5, "u9", 2.5)).toBe(false);
	expect(orders4.rating).toEqual({ average: 3.67, count: 3 });
	expect(flights5.rating).toEqual({ average: 2, count: 1 });
	const rated = searchListings(
		{ sort: { field: "RATING", direction: "DESCENDING" } },
		listings,
	);
	expect(titles(rated.values).slice(0, 2)).toEqual([
		"Orders board 4",
		"Flights board 5",
	]);

	named(listings, "Customers board 6").latestVersion.createdAt =
		"2026-11-20T00:00:00.000Z";
	named(listings, "Flights board 8").latestVersion.createdAt =
		"2026-11-24T00:00:00.000Z";
	const recent = searchListings(
		{ sort: { field: "RECENCY", direction: "DESCENDING" } },
		listings,
	);
	expect(titles(recent.values).slice(0, 2)).toEqual([
		"Flights board 8",
		"Customers board 6",
	]);
	const oldest = searchListings(
		{ pageSize: 100, sort: { field: "RECENCY", direction: "ASCENDING" } },
		listings,
	);
	expect(oldest.values.at(-1)?.latestVersion.about.fallbackTitle).toBe(
		"Flights board 8",
	);
});

test("name sort is ascending by default and descending on request", () => {
	const listings = seed();
	const ascending = searchListings({ pageSize: 3 }, listings);
	expect(titles(ascending.values)).toEqual([
		"Customers board 12",
		"Customers board 15",
		"Customers board 18",
	]);
	const descending = searchListings(
		{ pageSize: 1, sort: { field: "NAME", direction: "DESCENDING" } },
		listings,
	);
	expect(titles(descending.values)).toEqual(["Sales orders"]);
});

test("paging walks every listing once with tokens", () => {
	const listings = seed();
	const seen: string[] = [];
	let token: string | null = null;
	let pages = 0;
	do {
		const page = searchListings(
			{ pageSize: 7, pageToken: token ?? undefined },
			listings,
		);
		seen.push(...page.values.map((listing) => listing.id));
		token = page.nextPageToken;
		pages += 1;
	} while (token);
	expect(pages).toBe(5);
	expect(new Set(seen).size).toBe(30);
	expect(seen).toHaveLength(30);
	const last = searchListings({ pageSize: 7, pageToken: "28" }, listings);
	expect(last.values).toHaveLength(2);
	expect(last.nextPageToken).toBeNull();
	expect(searchListings({ pageSize: 500 }, listings).values).toHaveLength(30);
});

test("remote marketplace listings only join the pool when requested", () => {
	const local = marketplaceResolvers.searchMarketplaceProducts({});
	expect(local.totalNumberOfResults).toBe(2);
	const remote = marketplaceResolvers.searchMarketplaceProducts({
		filter: { clauses: [{ marketplaceRids: [remoteMarketplaceStore.rid] }] },
	});
	expect(remote.totalNumberOfResults).toBe(4);
});

test("ratings keep one entry per user and average the latest votes", () => {
	const listings = seed();
	const target = named(listings, "Orders board 7");
	rateListing(target, "alice", 5);
	rateListing(target, "bob", 1);
	rateListing(target, "alice", 4);
	expect(target.rating).toEqual({ average: 2.5, count: 2 });
});

test("installs, ratings and featured flags persist for real listings", async () => {
	const user = `test-${crypto.randomUUID()}`;
	const installs = await recordMarketplaceInstall("flight-operations");
	expect(installs).toBeGreaterThan(0);
	const rating = await rateMarketplaceProduct("flight-operations", user, 4);
	expect(rating?.count).toBeGreaterThan(0);
	expect(await rateMarketplaceProduct("flight-operations", user, 9)).toBeNull();
	expect(await rateMarketplaceProduct("missing-product", user, 4)).toBeNull();
	expect(await setMarketplaceProductFeatured("flight-operations", true)).toBe(
		true,
	);
	const stored = await kvGet<{
		entries: [string, { installationCount: number; isFeatured: boolean; ratings: Record<string, number> }][];
	}>("marketplace-data", "listings");
	const entry = stored?.entries.find(([id]) => id === "flight-operations")?.[1];
	expect(entry?.installationCount).toBe(installs);
	expect(entry?.ratings[user]).toBe(4);
	expect(entry?.isFeatured).toBe(true);
	await setMarketplaceProductFeatured("flight-operations", false);
});
