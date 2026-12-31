import { kvGet, kvWriter } from "../db";
import { currentUser } from "./current-user";

export type Stamp = { time: string; userId: string };

export type TagCategory = {
	rid: string;
	name: string;
	shortDescription: string | null;
	color: string | null;
	created: Stamp;
	modified: Stamp;
	organizationMarkings: string[];
};

export type Tag = {
	rid: string;
	name: string;
	shortDescription: string | null;
	category: string;
	created: Stamp;
	modified: Stamp;
};

export type Collection = {
	rid: string;
	name: string;
	description: string | null;
	longDescription?: string | null;
	requiredCategories?: string[];
	defaultGroupingCategory?: string | null;
	isOrdered?: boolean;
	created: Stamp;
	modified: Stamp;
	organizationMarkings: string[];
	resourceRids: string[];
};

export type RoleGrant = {
	role: string;
	principal: { type: "USER" | "GROUP" | "EVERYONE"; id: string };
};

export type Deprecation = {
	alternativeResources: Record<string, { description?: string }>;
	contact?: { principalId: string };
	deprecateBy?: string;
	description?: string;
};

type CompassState = {
	aliases: Record<string, string>;
	statuses: Record<string, string>;
	deprecations: Record<string, Deprecation>;
	categories: TagCategory[];
	tags: Tag[];
	tagged: Record<string, string[]>;
	collections: Collection[];
	imports: Record<string, string[]>;
	webLinks: Record<string, string>;
	favorites: Record<string, string>;
	roleGrants: Record<string, RoleGrant[]>;
	favoritesByUser: Record<string, Record<string, string>>;
};

const stamp = (): Stamp => ({
	time: new Date().toISOString(),
	userId: currentUser().id,
});

const defaults = (): CompassState => {
	const created = stamp();
	const category: TagCategory = {
		rid: "ri.compass.main.category.31fa2f05-71ea-48f9-afc3-4070228424e1",
		name: "Modeling",
		shortDescription: null,
		color: null,
		created,
		modified: created,
		organizationMarkings: [],
	};
	return {
		aliases: {},
		statuses: {},
		deprecations: {},
		categories: [category],
		tags: [
			{
				rid: "ri.compass.main.tag.1993262d-a64f-4811-a29c-f80aca1c939a",
				name: "Model Adapter",
				shortDescription: null,
				category: category.rid,
				created,
				modified: created,
			},
		],
		tagged: {},
		collections: [],
		imports: {},
		webLinks: {},
		favorites: {},
		roleGrants: {},
		favoritesByUser: {},
	};
};

const stored = await kvGet<Partial<CompassState>>("compass", "state");
const legacyFavorites = await kvGet<Record<string, string>>(
	"graphql-gateway",
	"favorites",
);

export const state: CompassState = {
	...defaults(),
	...stored,
	favorites: { ...(legacyFavorites ?? {}), ...(stored?.favorites ?? {}) },
	roleGrants: { ...(stored?.roleGrants ?? {}) },
	favoritesByUser: { ...(stored?.favoritesByUser ?? {}) },
};

export const saveState = kvWriter("compass", "state", () => state);

export const stampNow = stamp;

export const userFavorites = (
	userId = currentUser().id,
): Record<string, string> => {
	let map = state.favoritesByUser[userId];
	if (!map) {
		map =
			Object.keys(state.favoritesByUser).length === 0
				? { ...state.favorites }
				: {};
		state.favoritesByUser[userId] = map;
	}
	return map;
};

export const isFavorite = (rid: string, userId = currentUser().id) =>
	rid in userFavorites(userId);

export const setFavorite = (
	rid: string,
	favorite: boolean,
	userId = currentUser().id,
) => {
	const map = userFavorites(userId);
	if (favorite) map[rid] = new Date().toISOString();
	else delete map[rid];
	saveState();
};

export const categoryView = (category: TagCategory) => ({
	category,
	tags: state.tags.filter((tag) => tag.category === category.rid),
});

export const tagsOf = (rid: string) =>
	(state.tagged[rid] ?? []).flatMap((tagRid) => {
		const tag = state.tags.find((item) => item.rid === tagRid);
		return tag ? [tag] : [];
	});

export const collectionsOf = (rid: string) =>
	state.collections.filter((collection) =>
		collection.resourceRids.includes(rid),
	);

export const dropResource = (rid: string) => {
	delete state.aliases[rid];
	delete state.statuses[rid];
	delete state.deprecations[rid];
	delete state.tagged[rid];
	delete state.webLinks[rid];
	delete state.favorites[rid];
	delete state.roleGrants[rid];
	for (const map of Object.values(state.favoritesByUser)) delete map[rid];
	for (const collection of state.collections)
		collection.resourceRids = collection.resourceRids.filter(
			(item) => item !== rid,
		);
	for (const [project, rids] of Object.entries(state.imports))
		state.imports[project] = rids.filter((item) => item !== rid);
	saveState();
};
