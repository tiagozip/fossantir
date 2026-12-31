import { persistentMap } from "../lib/persistent-state";

const storeRid = "ri.marketplace.main.marketplace.demo";

export const marketplaceStore = {
	__typename: "LocalMarketplace",
	rid: storeRid,
	_id: storeRid,
	metadata: {
		__typename: "ResourceMetadata",
		rid: storeRid,
		_id: `${storeRid}:metadata`,
		name: "Demo products",
		description: "Reusable products built from the demo ontology.",
		parent: {
			rid: "ri.compass.main.folder.proj-demo",
			_id: "ri.compass.main.folder.proj-demo",
		},
	},
	storeMetadata: { _id: `${storeRid}:storeMetadata`, categories: [] },
};

const remoteStoreId = "marketplace-aipnow-product-referenceresources-bundle";
const remoteStoreRid =
	"ri.marketplace.main.marketplace.aipnow-reference-resources";

export const remoteMarketplaceStore = {
	__typename: "RemoteMarketplace",
	rid: remoteStoreRid,
	_id: remoteStoreRid,
	remoteId: remoteStoreId,
	name: "Reference examples",
	metadata: {
		__typename: "ResourceMetadata",
		rid: remoteStoreRid,
		_id: `${remoteStoreRid}:metadata`,
		name: "Reference examples",
		description: "Example products that show what each app can do.",
		parent: null,
	},
	storeMetadata: { _id: `${remoteStoreRid}:storeMetadata`, categories: [] },
};

export type InstallNotepad = { name: string; contents: unknown[] };

export type InstallPackage = {
	description: string;
	datasets: string[];
	notepads?: InstallNotepad[];
};

type Rating = { average: number | null; count: number };

const emptyRating = (): Rating => ({ average: null, count: 0 });

export const createListing = (
	store: typeof marketplaceStore | typeof remoteMarketplaceStore,
	id: string,
	name: string,
	description: string,
	splashTags: string[] = [],
	installPackage?: InstallPackage,
) => {
	const datasets = installPackage?.datasets ?? [];
	return {
		splashTags,
		installPackage,
		__typename: "MarketplaceProduct",
		id,
		_id: `${store.rid}:${id}`,
		marketplace: store,
		installationCount: 0,
		trashedInstallationCount: 0,
		rating: emptyRating(),
		status: "INSTALLABLE",
		attributes: {
			isFeatured: false,
			isPromoted: false,
			categorizedTags: [],
			categorizedTagsV2: splashTags.length
				? [{ category: "SPLASH_PAGE", appliedTags: splashTags }]
				: [],
			userDefinedTags: [],
		},
		latestInstallableVersion: {
			__typename: "MarketplaceProductVersion",
			_id: `${store.rid}:${id}:1`,
			versionId: installPackage ? `${id}-1` : "1",
			displayVersion: "1.0.0",
			releaseChannel: "RELEASE",
		},
		latestVersion: {
			__typename: "MarketplaceProductVersion",
			_id: `${store.rid}:${id}:1`,
			product: {
				__typename: "MarketplaceProduct",
				id,
				_id: `${store.rid}:${id}`,
			},
			versionId: installPackage ? `${id}-1` : "1",
			displayVersion: "1.0.0",
			releaseChannel: "RELEASE",
			installationMode: "PRODUCTION",
			createdAt: "2026-11-13T00:00:00.000Z",
			activeRecalls: [],
			shapes_Conjure: {
				inputShapes: {},
				outputShapes: Object.fromEntries(
					datasets.map((dataset) => [
						dataset,
						{
							producedByBlockType: "STATIC_DATASET",
							shape: {
								type: "tabularDatasource",
								tabularDatasource: {
									type: "DATASET",
									about: {
										fallbackTitle: dataset,
										fallbackDescription: `${dataset} dataset`,
										localizedTitle: {},
										localizedDescription: {},
									},
									schema: {
										fieldSchemaList: [],
									},
								},
							},
						},
					]),
				),
				inputGroups: {},
				shapeDependencies: [],
			},
			shapes: {
				inputShapes: [],
				outputShapes: [
					...datasets.map((dataset) => ({
						__typename: "MarketplaceOutputShape_CompassResource",
						_id: `${store.rid}:${id}:output:${dataset}`,
						id: dataset,
						about: {
							__typename: "MarketplaceLocalizedTitleAndDescription",
							title: [],
							description: [],
							fallbackTitle: dataset,
							fallbackDescription: "",
						},
						compassResourceType: "DATASET",
					})),
					...(installPackage?.notepads ?? []).map((notepad) => ({
						__typename: "MarketplaceOutputShape_CompassResource",
						_id: `${store.rid}:${id}:output:${notepad.name}`,
						id: notepad.name,
						about: {
							__typename: "MarketplaceLocalizedTitleAndDescription",
							title: [],
							description: [],
							fallbackTitle: notepad.name,
							fallbackDescription: "",
						},
						compassResourceType: "NOTEPAD",
					})),
				],
			},
			attributes: {
				isPromoted: false,
				isFeatured: false,
				categorizedTags: [],
				categorizedTagsV2: splashTags.length
					? [{ category: "SPLASH_PAGE", appliedTags: splashTags }]
					: [],
				userDefinedTags: [],
			},
			buildOption: {
				__typename: "MarketplaceProductVersionBuildOption_RequiredOnly",
			},
			linkedProductsV2: {
				__typename: "MarketplaceLinkedProductsResult_Success",
				values: [],
			},
			documentation: {
				markdownText: description,
				localizedSections: [],
				attachments: [],
				links: [],
			},
			changelog: {
				markdownText: "Initial demo product.",
				diffFromPreviousVersion: null,
			},
			about: {
				__typename: "MarketplaceLocalizedTitleAndDescription",
				title: [],
				description: [],
				fallbackTitle: name,
				fallbackDescription: description,
			},
			thumbnail: null,
		},
	};
};

export const marketplaceProducts = [
	createListing(
		marketplaceStore,
		"customer-orders",
		"Customer orders",
		"Customers, products, orders and their relationships.",
		[],
		{
			description: "Customers, products, orders and their relationships.",
			datasets: ["customers", "products", "orders"],
		},
	),
	createListing(
		marketplaceStore,
		"flight-operations",
		"Flight operations",
		"Flights and airports from the demo ontology.",
		[],
		{
			description: "Flights and airports from the demo ontology.",
			datasets: ["flights", "airports"],
		},
	),
];

const remoteProducts = [
	createListing(
		remoteMarketplaceStore,
		"supply-chain-starter",
		"Supply chain starter",
		"Orders, products and customers wired together with a ready made workflow.",
		["workshop", "pipelineBuilder", "logic", "vertex", "evals"],
		{
			description:
				"Orders, products and customers wired together with a ready made workflow.",
			datasets: ["customers", "products", "orders"],
		},
	),
	createListing(
		remoteMarketplaceStore,
		"flight-tracker-starter",
		"Flight tracker starter",
		"Flights and airports with a map, a table and a detail view.",
		["map", "vertex", "workshop", "codeWorkspaces"],
		{
			description:
				"Flights and airports with a map, a table and a detail view.",
			datasets: ["flights", "airports"],
		},
	),
	createListing(
		remoteMarketplaceStore,
		"incident-response-starter",
		"Incident response starter",
		"Events and actions for triaging and resolving incidents.",
		["logic", "workshop", "map", "codeWorkspaces", "pipelineBuilder", "evals"],
		{
			description: "Events and actions for triaging and resolving incidents.",
			datasets: ["events", "customers"],
		},
	),
	createListing(
		remoteMarketplaceStore,
		"notepad-customer-briefing",
		"Customer briefing notepad",
		"A notepad document that summarises customers and orders with headings, lists and a table.",
		["notepad"],
		{
			description:
				"A notepad document that summarises customers and orders with headings, lists and a table.",
			datasets: ["customers", "orders"],
			notepads: [
				{
					name: "Customer briefing",
					contents: [
						{ type: "heading-one", children: [{ text: "Customer briefing" }] },
						{
							type: "paragraph",
							children: [
								{
									text: "This example notepad was installed from Marketplace. It pairs the customers and orders datasets with a short weekly briefing.",
								},
							],
						},
						{ type: "heading-two", children: [{ text: "Highlights" }] },
						{
							type: "flat-list",
							listType: "BULLETED",
							children: [
								{
									type: "flat-list-item",
									nestLevel: 0,
									children: [{ text: "Enterprise customers placed the largest orders" }],
								},
								{
									type: "flat-list-item",
									nestLevel: 0,
									children: [{ text: "Order volume grew week over week" }],
								},
							],
						},
						{ type: "heading-two", children: [{ text: "Next steps" }] },
						{
							type: "paragraph",
							children: [
								{
									text: "Insert an Object Card or a chart from the Widget menu to bring live data into this briefing.",
								},
							],
						},
					],
				},
			],
		},
	),
];

export const allMarketplaceProducts = [
	...marketplaceProducts,
	...remoteProducts,
];

type Listing = (typeof allMarketplaceProducts)[number];

type SortField = "NAME" | "POPULARITY" | "RECENCY" | "RATING" | "RELEVANCE";

type SearchClause = {
	marketplaceRids?: string | string[];
	tags?: { category?: string; tag: string }[];
	productStatus?: string | string[];
	productMetadataQuery?: string;
	isFeatured?: boolean;
};

type SearchArgs = {
	filter?: { type?: string; clauses?: SearchClause | SearchClause[] };
	sort?: { field?: string; direction?: string };
	pageSize?: unknown;
	pageToken?: unknown;
};

const toList = <T>(value: T | T[] | undefined): T[] =>
	value === undefined ? [] : Array.isArray(value) ? value : [value];

const words = (text: string) =>
	text
		.toLowerCase()
		.split(/[^a-z0-9]+/)
		.filter(Boolean);

const tagsOf = (listing: Listing) =>
	listing.attributes.categorizedTagsV2.flatMap(({ category, appliedTags }) =>
		appliedTags.map((tag) => ({ category, tag })),
	);

const tokenScore = (listing: Listing, token: string) => {
	const name = listing.latestVersion.about.fallbackTitle.toLowerCase();
	const nameWords = words(name);
	const description = listing.latestVersion.about.fallbackDescription.toLowerCase();
	const tags = tagsOf(listing).map(({ tag }) => tag.toLowerCase());
	const inName = nameWords.includes(token) ? 5 : name.includes(token) ? 3 : 0;
	const inTags = tags.includes(token)
		? 3
		: tags.some((tag) => tag.includes(token))
			? 2
			: 0;
	const inDescription = description.includes(token) ? 1 : 0;
	return inName + inTags + inDescription;
};

const relevanceOf = (listing: Listing, tokens: string[]) =>
	tokens.reduce((sum, token) => sum + tokenScore(listing, token), 0);

const matchesClause = (listing: Listing, clause: SearchClause) => {
	const rids = toList(clause.marketplaceRids);
	const statuses = toList(clause.productStatus);
	const tags = toList(clause.tags);
	const queryTokens = words(clause.productMetadataQuery ?? "");
	if (rids.length && !rids.includes(listing.marketplace.rid)) return false;
	if (statuses.length && !statuses.includes(listing.status)) return false;
	if (
		typeof clause.isFeatured === "boolean" &&
		listing.attributes.isFeatured !== clause.isFeatured
	)
		return false;
	if (
		tags.length &&
		!tags.every((wanted) =>
			tagsOf(listing).some(
				({ category, tag }) =>
					tag === wanted.tag && (!wanted.category || category === wanted.category),
			),
		)
	)
		return false;
	return queryTokens.every((token) => tokenScore(listing, token) > 0);
};

const defaultDirections: Record<SortField, number> = {
	NAME: 1,
	POPULARITY: -1,
	RECENCY: -1,
	RATING: -1,
	RELEVANCE: -1,
};

const sortComparators: Record<
	SortField,
	(a: Listing, b: Listing, relevance: Map<Listing, number>) => number
> = {
	NAME: (a, b) =>
		a.latestVersion.about.fallbackTitle.localeCompare(
			b.latestVersion.about.fallbackTitle,
		),
	POPULARITY: (a, b) => a.installationCount - b.installationCount,
	RECENCY: (a, b) =>
		Date.parse(a.latestVersion.createdAt) - Date.parse(b.latestVersion.createdAt),
	RATING: (a, b) => (a.rating.average ?? 0) - (b.rating.average ?? 0),
	RELEVANCE: (a, b, relevance) => (relevance.get(a) ?? 0) - (relevance.get(b) ?? 0),
};

const isSortField = (value: string): value is SortField =>
	Object.hasOwn(sortComparators, value);

const facetsOf = (matches: Listing[]) => {
	const marketplaces = new Map<
		string,
		{ marketplace: Listing["marketplace"]; productCount: number }
	>();
	const statuses = new Map<string, { status: string; count: number }>();
	const tags = new Map<string, { category: string; tag: string; count: number }>();
	for (const listing of matches) {
		const market = marketplaces.get(listing.marketplace.rid) ?? {
			marketplace: listing.marketplace,
			productCount: 0,
		};
		market.productCount += 1;
		marketplaces.set(listing.marketplace.rid, market);
		const status = statuses.get(listing.status) ?? { status: listing.status, count: 0 };
		status.count += 1;
		statuses.set(listing.status, status);
		for (const { category, tag } of tagsOf(listing)) {
			const key = JSON.stringify([category, tag]);
			const entry = tags.get(key) ?? { category, tag, count: 0 };
			entry.count += 1;
			tags.set(key, entry);
		}
	}
	return {
		marketplaceCounts: [...marketplaces.values()],
		facets: {
			tags: [...tags.values()].sort(
				(a, b) => b.count - a.count || a.tag.localeCompare(b.tag),
			),
			statuses: [...statuses.values()],
			featuredCount: matches.filter((listing) => listing.attributes.isFeatured)
				.length,
		},
	};
};

export const searchListings = (
	args: Record<string, unknown>,
	listings: Listing[],
) => {
	const { filter, sort, pageSize, pageToken } = args as SearchArgs;
	const clauses = toList(filter?.clauses);
	const anyClause = filter?.type === "OR";
	const tokens = clauses.flatMap((clause) =>
		words(clause.productMetadataQuery ?? ""),
	);
	const matches = listings.filter(
		(listing) =>
			!clauses.length ||
			(anyClause
				? clauses.some((clause) => matchesClause(listing, clause))
				: clauses.every((clause) => matchesClause(listing, clause))),
	);
	const relevance = new Map(
		matches.map((listing) => [listing, relevanceOf(listing, tokens)]),
	);
	const requestedField = String(sort?.field ?? "").toUpperCase();
	const field: SortField = isSortField(requestedField)
		? requestedField
		: tokens.length
			? "RELEVANCE"
			: "NAME";
	const direction =
		sort?.direction === "ASCENDING"
			? 1
			: sort?.direction === "DESCENDING"
				? -1
				: defaultDirections[field];
	const sorted = [...matches].sort(
		(a, b) =>
			sortComparators[field](a, b, relevance) * direction ||
			a.latestVersion.about.fallbackTitle.localeCompare(
				b.latestVersion.about.fallbackTitle,
			) ||
			a.id.localeCompare(b.id),
	);
	const size = Math.min(100, Math.max(1, Number(pageSize) || 25));
	const offset = Math.max(0, Number(pageToken) || 0);
	return {
		values: sorted.slice(offset, offset + size),
		totalNumberOfResults: matches.length,
		nextPageToken: offset + size < matches.length ? String(offset + size) : null,
		aggregates: facetsOf(matches),
	};
};

const ratingsByListing = new WeakMap<Listing, Map<string, number>>();

const ratingsOf = (listing: Listing) => {
	const existing = ratingsByListing.get(listing);
	if (existing) return existing;
	const created = new Map<string, number>();
	ratingsByListing.set(listing, created);
	return created;
};

const summarize = (ratings: Map<string, number>): Rating => {
	const count = ratings.size;
	const total = [...ratings.values()].reduce((sum, rating) => sum + rating, 0);
	return {
		average: count ? Math.round((total / count) * 100) / 100 : null,
		count,
	};
};

export const rateListing = (listing: Listing, userId: string, rating: number) => {
	if (!Number.isInteger(rating) || rating < 1 || rating > 5) return false;
	const ratings = ratingsOf(listing);
	ratings.set(userId, rating);
	listing.rating = summarize(ratings);
	return true;
};

export const recordListingInstall = (listing: Listing) => {
	listing.installationCount += 1;
	return listing.installationCount;
};

export const setListingFeatured = (listing: Listing, featured: boolean) => {
	listing.attributes.isFeatured = featured;
	return listing.attributes.isFeatured;
};

type ListingState = {
	installationCount: number;
	isFeatured: boolean;
	ratings: Record<string, number>;
};

const listingState = await persistentMap<string, ListingState>(
	"marketplace-data",
	"listings",
);

for (const listing of allMarketplaceProducts) {
	const state = listingState.map.get(listing.id);
	if (!state) continue;
	listing.installationCount = state.installationCount;
	listing.attributes.isFeatured = state.isFeatured;
	const ratings = ratingsOf(listing);
	for (const [userId, rating] of Object.entries(state.ratings))
		ratings.set(userId, rating);
	listing.rating = summarize(ratings);
}

const listingById = (productId: string) =>
	allMarketplaceProducts.find((listing) => listing.id === productId);

const commit = (listing: Listing) => {
	listingState.map.set(listing.id, {
		installationCount: listing.installationCount,
		isFeatured: listing.attributes.isFeatured,
		ratings: Object.fromEntries(ratingsOf(listing)),
	});
	return listingState.save();
};

export const recordMarketplaceInstall = async (productId: string) => {
	const listing = listingById(productId);
	if (!listing) return null;
	const count = recordListingInstall(listing);
	await commit(listing);
	return count;
};

export const rateMarketplaceProduct = async (
	productId: string,
	userId: string,
	rating: number,
) => {
	const listing = listingById(productId);
	if (!listing || !rateListing(listing, userId, rating)) return null;
	await commit(listing);
	return listing.rating;
};

export const setMarketplaceProductFeatured = async (
	productId: string,
	featured: boolean,
) => {
	const listing = listingById(productId);
	if (!listing) return null;
	const isFeatured = setListingFeatured(listing, featured);
	await commit(listing);
	return isFeatured;
};

const remoteOrLocalPool = (args: Record<string, unknown>) => {
	const clauses = toList((args.filter as SearchArgs["filter"])?.clauses);
	const requested = clauses.flatMap((clause) => toList(clause.marketplaceRids));
	return requested.includes(remoteStoreRid)
		? allMarketplaceProducts
		: marketplaceProducts;
};

export const marketplaceResolvers = {
	marketplace: (args: Record<string, unknown>) =>
		args.rid === storeRid
			? marketplaceStore
			: args.rid === remoteStoreRid
				? remoteMarketplaceStore
				: null,
	remoteMarketplace: (args: Record<string, unknown>) =>
		args.remoteId === remoteStoreId ? remoteMarketplaceStore : null,
	remoteMarketplaces: () => ({
		values: [remoteMarketplaceStore],
		nextPageToken: null,
	}),
	searchMarketplaceInstallationJobDrafts: () => ({
		values: [],
		nextPageToken: null,
	}),
	searchMarketplaceInstallationJobs: () => ({
		values: [],
		totalNumberOfJobs: 0,
		nextPageToken: null,
	}),
	searchMarketplaceProducts: (args: Record<string, unknown>) =>
		searchListings(args, remoteOrLocalPool(args)),
};
