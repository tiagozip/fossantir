import { existsSync, readFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { kvGet, kvWriter } from "../db";
import { getIconPaths } from "@blueprintjs/icons/lib/esm/allPaths";
import { product } from "./product-flavor";
import { dataDir } from "./store";
import { gothamHref, gothamPaths } from "../../web/gotham/paths";

export const gothamLauncher = [
	{ id: "gaia", name: "Gaia", description: "Plot objects, tracks and annotations on a shared map.", icon: "globe-network", color: "#2d72d2" },
	{ id: "graph", name: "Graph", description: "Explore how objects link to each other.", icon: "graph", color: "#7961db" },
	{ id: "explorer", name: "Object Explorer", description: "Search and browse every object type.", icon: "search-template", color: "#238551" },
	{ id: "workbench", name: "Workbench", description: "Move cards through review stages on a board.", icon: "column-layout", color: "#c87619" },
	{ id: "dossier", name: "Dossier", description: "Write up an object with notes and linked records.", icon: "document", color: "#cd4246" },
	{ id: "browser", name: "Browser", description: "Read and annotate documents linked to objects.", icon: "document-open", color: "#147eb3" },
	{ id: "sheets", name: "Sheets", description: "Triage large sets of objects in a table.", icon: "th", color: "#29a634" },
	{ id: "slides", name: "Slides", description: "Build briefings from maps, graphs and objects.", icon: "presentation", color: "#d1980b" },
	{ id: "chat", name: "Chat", description: "Message your team in channels next to your work.", icon: "chat", color: "#2d72d2" },
	{ id: "inbox", name: "Inbox", description: "See shares, mentions and assignments in one place.", icon: "inbox", color: "#5f6b7c" },
	{ id: "warroom", name: "War Room", description: "Coordinate a live incident with a shared room.", icon: "people", color: "#ac2f33" },
	{ id: "logx", name: "LogX", description: "Track shipments, stock levels and deliveries.", icon: "truck", color: "#00a396" },
	{ id: "maverick", name: "Maverick", description: "Review model detections on imagery.", icon: "predictive-analysis", color: "#634dbf" },
	{ id: "video", name: "Video", description: "Watch and clip video linked to objects.", icon: "video", color: "#d33d17" },
	{ id: "satellites", name: "Satellites", description: "Track civilian satellites and plan imaging passes.", icon: "satellite", color: "#1f4b99" },
	{ id: "settings", name: "Settings", description: "Choose which Gotham apps show and set their defaults.", icon: "cog", color: "#404854" },
] as const;

export const gothamIcon = (id: string) => {
	const app = gothamLauncher.find((a) => a.id === id);
	if (!app) return undefined;
	const paths = (getIconPaths(app.icon, 20) ?? []).map((d) => `<path d="${d}" fill-rule="evenodd"/>`).join("");
	return `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40"><rect width="40" height="40" rx="6" fill="${app.color}"/><g transform="translate(10 10)" fill="#fff">${paths}</g></svg>`;
};

export const gothamStateDir = process.env.FOSSANTIR_GOTHAM_STATE ?? join(dataDir, "gotham");

const mavenApps = ["gaia", "workbench", "maverick", "logx"];
const basemaps = ["imagery", "dark"] as const;
const modes = ["2d", "globe"] as const;
const defaultStages = ["Intake", "Triage", "In progress", "Review", "Done"];

type Toggles = Record<string, boolean>;
type Stored = {
	apps?: Toggles;
	maven?: { apps?: Toggles };
	defaults?: { gaiaBasemap?: string; gaiaMode?: string; workbenchStages?: string[] };
};

const legacyFile = join(gothamStateDir, "app-settings.json");

let stored: Stored = (await kvGet<Stored>("gotham", "settings").catch(() => undefined)) ?? {};

const persist = kvWriter("gotham", "settings", () => stored);

if (!Object.keys(stored).length && existsSync(legacyFile)) {
	stored = JSON.parse(readFileSync(legacyFile, "utf8")) as Stored;
	await persist().catch(() => undefined);
	renameSync(legacyFile, `${legacyFile}.imported`);
}

const readStored = () => stored;

const effective = (overrides: Toggles | undefined, maven: boolean) =>
	Object.fromEntries(
		gothamLauncher.map((app) => [app.id, { enabled: app.id === "settings" || (overrides?.[app.id] ?? (!maven || mavenApps.includes(app.id))) }]),
	) as Record<string, { enabled: boolean }>;

const isMaven = () => product() === "maven";

export const gothamSettings = () => {
	const gotham = effective(stored.apps, false);
	const maven = effective(stored.maven?.apps, true);
	const defaults = stored.defaults ?? {};
	return {
		product: product(),
		apps: isMaven() ? maven : gotham,
		gotham: { apps: gotham },
		maven: { apps: maven },
		defaults: {
			gaiaBasemap: (basemaps as readonly string[]).includes(defaults.gaiaBasemap ?? "") ? defaults.gaiaBasemap : "imagery",
			gaiaMode: (modes as readonly string[]).includes(defaults.gaiaMode ?? "") ? defaults.gaiaMode : "2d",
			workbenchStages: defaults.workbenchStages?.length ? defaults.workbenchStages : defaultStages,
		},
	};
};

const toggles = (input: unknown) => {
	if (!input || typeof input !== "object") return undefined;
	const entries = Object.entries(input as Record<string, { enabled?: unknown }>)
		.filter(([id, value]) => gothamLauncher.some((app) => app.id === id) && typeof value?.enabled === "boolean")
		.map(([id, value]) => [id, value.enabled as boolean]);
	return Object.fromEntries(entries) as Toggles;
};

export const saveGothamSettings = async (input: Record<string, unknown>) => {
	const apps = toggles(input.apps);
	const next: Stored = { ...stored };
	if (apps) {
		if (isMaven()) next.maven = { ...stored.maven, apps: { ...stored.maven?.apps, ...apps } };
		else next.apps = { ...stored.apps, ...apps };
	}
	const mavenToggles = toggles((input.maven as { apps?: unknown } | undefined)?.apps);
	if (mavenToggles) next.maven = { ...next.maven, apps: { ...next.maven?.apps, ...mavenToggles } };
	const gothamApps = toggles((input.gotham as { apps?: unknown } | undefined)?.apps);
	if (gothamApps) next.apps = { ...next.apps, ...gothamApps };
	const defaults = input.defaults as Stored["defaults"] | undefined;
	if (defaults && typeof defaults === "object") {
		const stages = Array.isArray(defaults.workbenchStages)
			? defaults.workbenchStages.filter((s): s is string => typeof s === "string" && s.trim() !== "").map((s) => s.trim())
			: undefined;
		next.defaults = {
			...stored.defaults,
			...((basemaps as readonly string[]).includes(defaults.gaiaBasemap ?? "") && { gaiaBasemap: defaults.gaiaBasemap }),
			...((modes as readonly string[]).includes(defaults.gaiaMode ?? "") && { gaiaMode: defaults.gaiaMode }),
			...(stages && { workbenchStages: stages }),
		};
	}
	stored = next;
	await persist();
	return gothamSettings();
};

const enabledLauncher = () => {
	const { apps } = gothamSettings();
	return gothamLauncher.filter((app) => apps[app.id]?.enabled);
};

export const gothamMetadata = (origin: string) =>
	enabledLauncher().map((app) => ({
		id: { producerId: "WORKSPACE", appId: `gotham-${app.id}` },
		name: { defaultValue: app.name, locales: {} },
		description: { defaultValue: app.description, locales: {} },
		icon: { type: "iconUrl", iconUrl: `${origin}/gotham/assets/icons/${app.id}.svg` },
		route: `${origin}${gothamHref(app.id)}`,
		environments: ["WEB", "ATHENA"],
		opens: [],
		pairability: { type: "pairable", pairable: {} },
		isHidden: null,
	}));

export const gothamPromoted = () =>
	enabledLauncher().map((app) => {
		const rid = `ri.fossantir.main.gotham-app.${app.id}`;
		return {
			__typename: "PromotedApplication",
			_id: `PromotedApplication:${rid}`,
			rid,
			name: app.name,
			description: app.description,
			icon: { locator: app.icon, color: app.color },
			imageSource: null,
			applicationOwner: null,
			openInNewTab: false,
			favorited: false,
			promotedResource: {
				__typename: "ResourceMetadata",
				_id: `ResourceMetadata:${rid}`,
				rid,
				name: app.name,
				openUrl: gothamHref(app.id),
				tags: [],
				collections: [],
			},
		};
	});

export const gothamDefaultHref = () => gothamHref(enabledLauncher()[0]?.id ?? "settings");

export const gothamApplicationRoutes = () =>
	Object.fromEntries(enabledLauncher().map((app) => [gothamPaths[app.id], gothamHref(app.id)])) as Record<string, string>;
