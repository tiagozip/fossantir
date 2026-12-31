
import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, normalize, sep } from "node:path";
import { inflateRawSync } from "node:zlib";
import { currentUser } from "../lib/current-user";
import { persistentMap } from "../lib/persistent-state";
import { byRid, dataDir } from "../lib/store";
import { type Ctx, json, type Service } from "../router";
import { mcpThirdPartyApps } from "./mcp-hub";
import { applications, } from "./third-party-applications";

type SiteVersion = { version: string; createdAt: string; files: number; bytes: number; snapshot: boolean };
type Site = { rid: string; slug: string; deployedVersion: string | null; versions: SiteVersion[] };

const API = "/api/v2/thirdPartyApplications";
const VERSION = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/;
const MAX_FILES = 5000;
const MAX_BYTES = Number(process.env.FOSSANTIR_APPS_MAX_BYTES) || 64 * 1024 * 1024;

const { map: sites, save } = await persistentMap<string, Site>("app-hosting", "sites");

export const sitesDir = () => process.env.FOSSANTIR_APPS_DIR ?? join(dataDir, "apps");
const versionDir = (site: Site, version: string) => join(sitesDir(), site.rid.split(".").pop() ?? site.rid, version);

const error = (status: number, errorCode: string, errorName: string, parameters: Record<string, unknown> = {}) =>
	json({ errorCode, errorName, errorInstanceId: crypto.randomUUID(), parameters }, { status });

const appName = (rid: string) => {
	const app = applications.get(rid);
	const version = (app?.version ?? {}) as Record<string, unknown>;
	return String(app?.name ?? version.displayName ?? mcpThirdPartyApps.get(rid)?.name ?? "");
};

const appExists = (rid: string) => applications.has(rid) || mcpThirdPartyApps.has(rid);

const mayPublish = (rid: string) => {
	const user = currentUser();
	if (user.isAdmin) return true;
	return byRid(rid)?.createdBy === user.id;
};

const refused = (rid: string) =>
	error(403, "PERMISSION_DENIED", "ThirdPartyApplications:PermissionDenied", {
		thirdPartyApplicationRid: rid,
	});

const slugify = (value: string) =>
	value
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-|-$/g, "")
		.slice(0, 48);

const uniqueSlug = (rid: string, wanted: string) => {
	const base = slugify(wanted) || (rid.split(".").pop() ?? "app").slice(0, 8);
	const taken = (slug: string) => [...sites.values()].some((s) => s.slug === slug && s.rid !== rid);
	if (!taken(base)) return base;
	return `${base}-${(rid.split(".").pop() ?? "").slice(0, 6)}`;
};

const siteFor = (rid: string, wantedSlug?: string | null) => {
	const existing = sites.get(rid);
	if (existing) return existing;
	const site: Site = { rid, slug: uniqueSlug(rid, wantedSlug || appName(rid)), deployedVersion: null, versions: [] };
	sites.set(rid, site);
	return site;
};

export const siteUrl = (site: Site) => `/apps/${site.slug}/`;

const website = (rid: string, site?: Site) => ({
	thirdPartyApplicationRid: rid,
	...(site?.deployedVersion && { deployedVersion: site.deployedVersion }),
	subdomains: site ? [siteUrl(site)] : [],
	slug: site?.slug ?? null,
});

const unzip = (buf: Buffer) => {
	let end = buf.length - 22;
	while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--;
	if (end < 0) return undefined;
	const count = buf.readUInt16LE(end + 10);
	if (count > MAX_FILES) return undefined;
	let total = 0;
	let at = buf.readUInt32LE(end + 16);
	const files = new Map<string, Uint8Array>();
	for (let i = 0; i < count; i++) {
		if (buf.readUInt32LE(at) !== 0x02014b50) return undefined;
		const method = buf.readUInt16LE(at + 10);
		const size = buf.readUInt32LE(at + 20);
		const declared = buf.readUInt32LE(at + 24);
		total += declared;
		if (total > MAX_BYTES) return undefined;
		const nameLength = buf.readUInt16LE(at + 28);
		const local = buf.readUInt32LE(at + 42);
		const name = buf.toString("utf8", at + 46, at + 46 + nameLength);
		at += 46 + nameLength + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
		if (name.endsWith("/")) continue;
		const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
		const raw = buf.subarray(start, start + size);
		if (method !== 0 && method !== 8) return undefined;
		const data = (() => {
			if (method === 0) return raw;
			try {
				return inflateRawSync(raw, { maxOutputLength: declared + 1 });
			} catch {
				return undefined;
			}
		})();
		if (!data || data.length !== declared) return undefined;
		files.set(name, data);
	}
	return files;
};

const cleanEntries = (files: Map<string, Uint8Array>) => {
	const entries = [...files.entries()]
		.map(([name, data]) => [normalize(name.replaceAll("\\", "/")).replace(/^\/+/, ""), data] as const)
		.filter(([name]) => !name.startsWith("__MACOSX/") && !name.endsWith(".DS_Store"));
	if (entries.some(([name]) => name === ".." || name.startsWith(`..${sep}`) || name.startsWith("../")))
		return undefined;
	if (entries.some(([name]) => name === "index.html")) return entries;
	const roots = new Set(entries.map(([name]) => name.split("/")[0]));
	const [root] = roots;
	if (roots.size !== 1 || !entries.some(([name]) => name === `${root}/index.html`)) return entries;
	return entries.map(([name, data]) => [name.slice(root.length + 1), data] as const);
};

const upload = async (ctx: Ctx, rid: string, snapshot: boolean) => {
	const version = ctx.url.searchParams.get("version") ?? "";
	if (!VERSION.test(version))
		return error(400, "INVALID_ARGUMENT", "ThirdPartyApplications:InvalidVersion", { version });
	const site = siteFor(rid, ctx.url.searchParams.get("slug"));
	if (site.versions.some((v) => v.version === version))
		return error(409, "CONFLICT", "ThirdPartyApplications:VersionAlreadyExists", { version });
	const buf = Buffer.from(await ctx.req.arrayBuffer());
	const files = buf.length ? unzip(buf) : undefined;
	const entries = files && cleanEntries(files);
	if (!entries?.length)
		return error(400, "INVALID_ARGUMENT", "ThirdPartyApplications:InvalidWebsiteBundle", {
			reason: "expected a zip file with an index.html",
		});
	if (!entries.some(([name]) => name === "index.html"))
		return error(400, "INVALID_ARGUMENT", "ThirdPartyApplications:InvalidWebsiteBundle", {
			reason: "the zip has no index.html at its root",
		});
	const dir = versionDir(site, version);
	await rm(dir, { recursive: true, force: true });
	for (const [name, data] of entries) {
		const target = join(dir, name);
		await mkdir(dirname(target), { recursive: true });
		await writeFile(target, data);
	}
	site.versions.push({
		version,
		createdAt: new Date().toISOString(),
		files: entries.length,
		bytes: entries.reduce((sum, [, data]) => sum + data.length, 0),
		snapshot,
	});
	save();
	return json({ version });
};

const websiteApi = async (ctx: Ctx) => {
	const parts = ctx.path.slice(API.length).split("/").filter(Boolean);
	const [rid, section, sub, leaf] = parts;
	if (!rid || section !== "website") return undefined;
	if (!appExists(rid) && !sites.has(rid))
		return error(404, "NOT_FOUND", "ThirdPartyApplications:ThirdPartyApplicationNotFound", {
			thirdPartyApplicationRid: rid,
		});
	const { method } = ctx;
	if (!sub && method === "GET") return json(website(rid, sites.get(rid)));
	if (method !== "GET" && !mayPublish(rid)) return refused(rid);
	if (sub === "deploy" && method === "POST") {
		const { version } = ((await ctx.body()) ?? {}) as { version?: string };
		const site = sites.get(rid);
		if (!site?.versions.some((v) => v.version === version))
			return error(404, "NOT_FOUND", "ThirdPartyApplications:VersionNotFound", { version });
		site.deployedVersion = String(version);
		save();
		return json(website(rid, site));
	}
	if (sub === "undeploy" && method === "POST") {
		const site = sites.get(rid);
		if (site) {
			site.deployedVersion = null;
			save();
		}
		return json(website(rid, site));
	}
	if (sub !== "versions") return undefined;
	if (!leaf && method === "GET") {
		const all = sites.get(rid)?.versions ?? [];
		const size = Math.max(1, Math.min(1000, Number(ctx.url.searchParams.get("pageSize") ?? 100) || 100));
		const offset = Number(ctx.url.searchParams.get("pageToken") ?? 0) || 0;
		const data = all.slice(offset, offset + size).map((v) => ({ version: v.version }));
		return json({ data, ...(offset + size < all.length && { nextPageToken: String(offset + size) }) });
	}
	if (leaf === "upload" && method === "POST") return upload(ctx, rid, false);
	if (leaf === "uploadSnapshot" && method === "POST") return upload(ctx, rid, true);
	if (!leaf) return undefined;
	const site = sites.get(rid);
	const found = site?.versions.find((v) => v.version === leaf);
	if (!site || !found) return error(404, "NOT_FOUND", "ThirdPartyApplications:VersionNotFound", { version: leaf });
	if (method === "GET") return json({ version: found.version });
	if (method !== "DELETE") return undefined;
	if (site.deployedVersion === leaf)
		return error(400, "INVALID_ARGUMENT", "ThirdPartyApplications:CannotDeleteDeployedVersion", { version: leaf });
	site.versions = site.versions.filter((v) => v.version !== leaf);
	await rm(versionDir(site, leaf), { recursive: true, force: true });
	save();
	return new Response(null, { status: 204 });
};

const notDeployed = (slug: string) =>
	new Response(`no deployed version for /apps/${slug}/`, {
		status: 404,
		headers: { "content-type": "text/plain; charset=utf-8" },
	});

const serveSite = async ({ path, method, url }: Ctx) => {
	if (method !== "GET" && method !== "HEAD") return undefined;
	const [slug, ...rest] = path.slice("/apps/".length).split("/");
	if (!slug) return undefined;
	if (path === `/apps/${slug}`) return Response.redirect(`/apps/${slug}/${url.search}`, 302);
	const site = [...sites.values()].find((s) => s.slug === slug);
	if (!site?.deployedVersion) return notDeployed(slug);
	const root = versionDir(site, site.deployedVersion);
	const wanted = normalize(join(root, rest.join("/") || "index.html"));
	if (wanted !== root && !wanted.startsWith(`${root}${sep}`)) return notDeployed(slug);
	const direct = Bun.file(wanted);
	const exists = (await direct.exists()) && !wanted.endsWith(sep);
	const last = rest.at(-1) ?? "";
	if (!exists && last.includes(".")) return new Response("not found", { status: 404 });
	const chosen = exists ? direct : Bun.file(join(root, "index.html"));
	return new Response(chosen, {
		headers: {
			"content-type": chosen.type,
			"cache-control": "no-cache",
			"x-content-type-options": "nosniff",
		},
	});
};

export const hostedApps = {
	name: "app-hosting-static",
	prefix: "/apps",
	handle: serveSite,
} satisfies Service;

export default {
	name: "app-hosting",
	prefix: API,
	handle: websiteApi,
} satisfies Service;
