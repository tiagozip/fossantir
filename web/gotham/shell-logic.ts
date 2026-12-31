import { type FileKind, fileKinds } from "../../server/lib/gotham-kinds";
import { gothamAppFor, gothamHref, gothamPaths } from "./paths";

export type KeyLike = { key: string; code?: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean; isComposing?: boolean; keyCode?: number };
export type ClickLike = { button: number; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean };

export const isSearchShortcut = (e: KeyLike) => {
	if (e.isComposing || e.keyCode === 229) return false;
	return e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && (e.code === "Space" || e.key === " ");
};

export const isPlainClick = (e: ClickLike) => e.button === 0 && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey;

export const searchHref = (query: string) => {
	const q = query.trim();
	return q ? `/workspace/objectExplorer?q=${encodeURIComponent(q)}` : "/workspace/objectExplorer";
};

export const recentKinds = (Object.keys(fileKinds) as FileKind[]).filter((kind) => kind !== "sources");

export type RecentItem = { app: string; kind: FileKind; id: string; title: string; at: string; href: string };

type Row = { id: string; updatedAt?: string; createdAt?: string; [key: string]: unknown };

export const openHref = (kind: FileKind, id: string) => `${gothamHref(fileKinds[kind].app) ?? "/"}?${fileKinds[kind].param}=${encodeURIComponent(id)}`;

export const recentItems = (lists: Partial<Record<FileKind, Row[]>>, limit = 8): RecentItem[] =>
	recentKinds
		.flatMap((kind) =>
			(lists[kind] ?? []).map((row) => ({
				app: fileKinds[kind].app,
				kind,
				id: row.id,
				title: String(row[fileKinds[kind].field] ?? "") || fileKinds[kind].untitled,
				at: row.updatedAt ?? row.createdAt ?? "",
				href: openHref(kind, row.id),
			})),
		)
		.sort((a, b) => b.at.localeCompare(a.at))
		.slice(0, limit);

export type Grant = { role?: string; principal?: { type?: string; id?: string } };

export const grantKey = (grant: Grant) => (grant.principal?.type === "EVERYONE" ? "EVERYONE:" : `${grant.principal?.type}:${grant.principal?.id}`);

export const namedGrants = (grants: Grant[]) => {
	const seen = new Map<string, Grant>();
	for (const grant of grants) {
		if (!grant.principal?.type) continue;
		if (grant.principal.type !== "EVERYONE" && !grant.principal.id) continue;
		seen.set(grantKey(grant), grant);
	}
	return [...seen.values()];
};

export type Star = { href: string; title: string; app?: string };

const favoriteHref = (href: string) => href.replace(/^\/gotham\/([a-z]+)(?=[?#]|$)/, (path, id: string) => (Object.hasOwn(gothamPaths, id) ? gothamHref(id) ?? path : path));

export const readStars = (raw: unknown): Star[] => {
	if (!Array.isArray(raw)) return [];
	const stars = new Map<string, Star>();
	for (const entry of raw) {
		const row = typeof entry === "string" ? { href: entry } : entry;
		if (!row || typeof row.href !== "string" || !row.href.startsWith("/")) continue;
		const href = favoriteHref(row.href);
		stars.set(href, { href, title: typeof row.title === "string" && row.title ? row.title : href, ...(typeof row.app === "string" ? { app: row.app } : {}) });
	}
	return [...stars.values()];
};

export const toggleStar = (stars: Star[], star: Star) => (stars.some((s) => s.href === star.href) ? stars.filter((s) => s.href !== star.href) : [...stars, star]);

export const enabledApps = <T extends { id: string }>(apps: T[], settings?: { apps?: Record<string, { enabled?: boolean }> }) => apps.filter((app) => app.id !== "settings" && settings?.apps?.[app.id]?.enabled !== false);

export const gothamRoots = ["/workspace/compass", "/workspace/control-panel", "/workspace/apps", "/workspace/functions", "/workspace/ontology"];

export const leavesGotham = (href: string) => gothamRoots.some((root) => href === root || href.startsWith(`${root}/`) || href.startsWith(`${root}?`));

const appFileParams = new Map<string, string[]>();
for (const { app, param } of Object.values(fileKinds)) {
	appFileParams.set(app, [...(appFileParams.get(app) ?? []), param]);
}

export const canRetitleStar = (app: { id: string; name: string }, href: string, rawTitle: string, fileRid?: string) => {
	if (!rawTitle) return false;
	const hashIndex = href.indexOf("#");
	const beforeHash = hashIndex >= 0 ? href.slice(0, hashIndex) : href;
	const hash = hashIndex >= 0 ? href.slice(hashIndex) : "";
	const [path, query = ""] = beforeHash.split("?", 2);
	if ((gothamAppFor(path.split("/")[2], hash) ?? "gaia") !== app.id) return false;
	const params = new URLSearchParams(query);
	for (const param of appFileParams.get(app.id) ?? []) {
		const wanted = params.get(param);
		if (wanted && fileRid !== wanted) return false;
	}
	if (rawTitle === app.name && (((app.id === "dossier" || app.id === "browser") && params.has("object")) || (app.id === "chat" && params.has("channel")))) return false;
	return true;
};

export const retitleStar = (stars: Star[], href: string, title: string) => {
	const current = stars.find((s) => s.href === href);
	if (!current || !title || current.title === title) return stars;
	return stars.map((s) => (s.href === href ? { ...s, title } : s));
};
