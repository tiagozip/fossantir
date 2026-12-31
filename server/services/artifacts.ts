import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { kvGet, kvSet, pg, transaction } from "../db";
import { signingKey } from "../lib/accounts";
import { currentUser } from "../lib/current-user";
import { assertAccess, authorize, organizationOf, organizationsOf, READ, readabilityFor, requireWrite, WRITE, writableSet } from "../lib/access";
import { invalidArgument, resourceNotFound } from "../lib/conjure";
import { readEnrollments } from "../lib/enrollment-store";
import { byRid, childrenOf, flush, me, now, org, resources } from "../lib/store";
import { enrollmentRid } from "../lib/workspace-settings-store";
import { json, type Service } from "../router";
import { conjureErrorResponse } from "../lib/conjure";
import { trashedRids } from "./compass";

const prefix = "/artifacts/api";
const searchPrefix = "/foundry-search/api";
const namespaceConfig = async () => {
	const organization = organizationsOf(currentUser().id)[0] ?? org.rid;
	const security = await kvGet<{ markings: string[]; classificationString: string }>("artifacts-namespace-security", organization);
	return {
		rid: `ri.artifacts.main.namespace.${organization.split(".").pop()}`,
		security: security ?? { markings: [], classificationString: "" },
	};
};

const idsToDelete = async (input: unknown) => {
	if (!Array.isArray(input) || input.some((id) => typeof id !== "string"))
		return invalidArgument();
	const writable = await writableSet([...repositories.keys()]);
	const known = new Set([...entries.values()]
		.filter((entry) => writable.has(entry.repositoryRid))
		.map((entry) => artifactId(entry.repositoryRid, entry.layout, entry.path)));
	return json({ artifactIds: [...new Set(input)].filter((id) => known.has(id)), requested: input });
};
const layouts = ["conda", "pypi", "docker", "maven", "npm"] as const;
const mime: Record<string, string> = {
	png: "image/png",
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	gif: "image/gif",
	svg: "image/svg+xml",
	webp: "image/webp",
	json: "application/json",
	txt: "text/plain",
	html: "text/html",
	css: "text/css",
	js: "text/javascript",
	pdf: "application/pdf",
};
const safeType = (type?: string) => {
	const base = type?.split(";")[0].trim().toLowerCase() ?? "";
	return ["image/png", "image/jpeg", "image/gif", "image/webp"].includes(base)
		? base
		: "application/octet-stream";
};
const pixel = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
	"base64",
);

type Repository = {
	rid: string;
	backing: string[];
	createdBy: string;
	createdAt: string;
};
type Entry = {
	repositoryRid: string;
	layout: string;
	path: string;
	sizeBytes: number;
	contentType: string;
	recalledReason: string | null;
	recalledAt: string | null;
	createdAt: string;
	name: string | null;
	group: string | null;
	version: string | null;
};

const repositories = new Map<string, Repository>();
const downloads = new Map<string, Map<number, number>>();
const consumerDownloads = new Map<string, Map<number, Map<string, number>>>();
const npmVersions = new Map<string, string[]>();
const entries = new Map<string, Entry>();
const entryKey = (repositoryRid: string, layout: string, path: string) =>
	`${repositoryRid}\u0000${layout}\u0000${path}`;

const toIso = (value: unknown) =>
	value instanceof Date ? value.toISOString() : String(value);

export const identify = (layout: string, path: string) => {
	const none = { name: null, group: null, version: null };
	const file = path.split("/").at(-1) ?? "";
	if (layout === "conda") {
		const stem = file.replace(/\.(tar\.bz2|conda)$/, "");
		if (stem === file) return none;
		const parts = stem.split("-");
		if (parts.length < 3) return none;
		return {
			name: parts.slice(0, -2).join("-"),
			group: null,
			version: parts.at(-2) ?? null,
		};
	}
	if (layout === "pypi") {
		const stem = file.replace(/\.(tar\.gz|tar\.bz2|zip|whl|egg)$/, "");
		if (stem === file) return none;
		if (file.endsWith(".whl")) {
			const [name, version] = stem.split("-");
			return { name: name ?? null, group: null, version: version ?? null };
		}
		const cut = stem.lastIndexOf("-");
		if (cut < 1) return none;
		return {
			name: stem.slice(0, cut),
			group: null,
			version: stem.slice(cut + 1),
		};
	}
	if (layout === "maven") {
		const segments = path.split("/").filter(Boolean);
		if (segments.length < 4) return none;
		const artifact = segments.at(-3);
		const version = segments.at(-2);
		if (/\.(md5|sha1|sha256|sha512|asc)$/.test(file)) return none;
		if (!file.startsWith(`${artifact}-${version}`)) return none;
		return {
			name: artifact ?? null,
			group: segments.slice(0, -3).join("."),
			version: version ?? null,
		};
	}
	if (layout === "npm") {
		if (path.includes("/-/")) return none;
		return { name: decodeURIComponent(path), group: null, version: null };
	}
	if (layout === "docker") {
		const segments = path.split("/").filter(Boolean);
		if (segments.length < 2) return none;
		const tag = (segments.at(-1) ?? "").replace(/\.tar(\.gz)?$/, "");
		if (!tag) return none;
		return { name: segments.slice(0, -1).join("/"), group: null, version: tag };
	}
	return none;
};

const load = async () => {
	for (const row of await pg`select rid, backing_rids, created_by, created_at from artifacts_repositories`)
		repositories.set(row.rid, {
			rid: row.rid,
			backing: row.backing_rids,
			createdBy: row.created_by,
			createdAt: toIso(row.created_at),
		});
	for (const row of await pg`select repository_rid, layout, path, content_type, size_bytes, recalled_reason, recalled_at, created_at from artifacts_objects`)
		entries.set(entryKey(row.repository_rid, row.layout, row.path), {
			repositoryRid: row.repository_rid,
			layout: row.layout,
			path: row.path,
			sizeBytes: Number(row.size_bytes),
			contentType: row.content_type,
			recalledReason: row.recalled_reason,
			recalledAt: row.recalled_at ? toIso(row.recalled_at) : null,
			createdAt: toIso(row.created_at),
			...identify(row.layout, row.path),
		});
};

await load();

for (const row of await pg`select repository_rid, path, content from artifacts_objects where layout = 'npm' and path not like '%/-/%'`)
	npmVersions.set(
		entryKey(row.repository_rid, "npm", row.path),
		Object.keys(
			JSON.parse(new TextDecoder().decode(row.content)).versions ?? {},
		),
	);

for (const row of await pg`select repository_rid, layout, path, day, count from artifacts_downloads`) {
	const key = entryKey(row.repository_rid, row.layout, row.path);
	const days = downloads.get(key) ?? new Map<number, number>();
	days.set(Number(row.day), Number(row.count));
	downloads.set(key, days);
}

for (const row of await pg`select repository_rid, layout, path, consumer_rid, day, count from artifacts_consumer_downloads`) {
	const key = entryKey(row.repository_rid, row.layout, row.path);
	const days = consumerDownloads.get(key) ?? new Map<number, Map<string, number>>();
	const dayMap = days.get(Number(row.day)) ?? new Map<string, number>();
	dayMap.set(row.consumer_rid, Number(row.count));
	days.set(Number(row.day), dayMap);
	consumerDownloads.set(key, days);
}

const countDownload = async (rid: string, layout: string, path: string) => {
	const key = entryKey(rid, layout, path);
	const day = Math.floor(Date.now() / 864e5);
	const days = downloads.get(key) ?? new Map<number, number>();
	days.set(day, (days.get(day) ?? 0) + 1);
	downloads.set(key, days);
	await pg`insert into artifacts_downloads (repository_rid, layout, path, day, count)
		values (${rid}, ${layout}, ${path}, ${day}, 1)
		on conflict (repository_rid, layout, path, day) do update set count = artifacts_downloads.count + 1`;

	const consumerId = currentUser().id;
	const consumerRid = consumerId.startsWith("ri.") ? consumerId : `ri.multipass..user.${consumerId}`;

	const consumerDays = consumerDownloads.get(key) ?? new Map<number, Map<string, number>>();
	const dayMap = consumerDays.get(day) ?? new Map<string, number>();
	dayMap.set(consumerRid, (dayMap.get(consumerRid) ?? 0) + 1);
	consumerDays.set(day, dayMap);
	consumerDownloads.set(key, consumerDays);
	await pg`insert into artifacts_consumer_downloads (repository_rid, layout, path, consumer_rid, day, count)
		values (${rid}, ${layout}, ${path}, ${consumerRid}, ${day}, 1)
		on conflict (repository_rid, layout, path, consumer_rid, day) do update set count = artifacts_consumer_downloads.count + 1`;
};

export const downloadCounts = (
	rid: string,
	layout: string,
	path: string,
	from: number,
	to: number,
) => {
	const days = downloads.get(entryKey(rid, layout, path));
	const consumerDays = consumerDownloads.get(entryKey(rid, layout, path));
	const counts = Array.from(
		{ length: Math.max(0, to - from + 1) },
		(_, index) => days?.get(from + index) ?? 0,
	);
	const byConsumer = new Map<string, number>();
	for (let i = from; i <= to; i++) {
		const dayMap = consumerDays?.get(i);
		if (!dayMap) continue;
		for (const [consumerRid, count] of dayMap.entries()) {
			byConsumer.set(consumerRid, (byConsumer.get(consumerRid) ?? 0) + count);
		}
	}
	return {
		downloadCounts: counts,
		downloadsByConsumer: Array.from(byConsumer.entries()).map(([consumerRid, downloadCount]) => ({
			consumer: { rid: consumerRid, _id: Buffer.from(consumerRid).toString("base64") },
			downloadCount,
		})),
	};
};

const store = async (
	repositoryRid: string,
	layout: string,
	path: string,
	data: Uint8Array,
	contentType: string,
) => {
	const key = entryKey(repositoryRid, layout, path);
	const previous = entries.get(key);
	const createdAt = previous?.createdAt ?? now();
	await pg`insert into artifacts_objects (repository_rid, layout, path, content, content_type, size_bytes, created_at)
		values (${repositoryRid}, ${layout}, ${path}, ${Buffer.from(data)}, ${contentType}, ${data.byteLength}, ${createdAt})
		on conflict (repository_rid, layout, path) do update
		set content = excluded.content, content_type = excluded.content_type, size_bytes = excluded.size_bytes`;
	const entry: Entry = {
		repositoryRid,
		layout,
		path,
		sizeBytes: data.byteLength,
		contentType,
		recalledReason: previous?.recalledReason ?? null,
		recalledAt: previous?.recalledAt ?? null,
		createdAt,
		...identify(layout, path),
	};
	entries.set(key, entry);
	return entry;
};

export const dockerImage = async (
	repositoryRid: string,
	name: string,
	tagOrDigest: string,
) => {
	const candidates = entriesOf(repositoryRid, "docker").filter(
		(entry) => entry.name === name && entry.version === tagOrDigest,
	);
	const entry = candidates[0];
	if (!entry) return undefined;
	return await read(repositoryRid, "docker", entry.path);
};

const read = async (repositoryRid: string, layout: string, path: string) => {
	if (!entries.has(entryKey(repositoryRid, layout, path))) return undefined;
	const row = (
		await pg`select content from artifacts_objects
			where repository_rid = ${repositoryRid} and layout = ${layout} and path = ${path}`
	)[0];
	return row ? new Uint8Array(row.content) : undefined;
};

const remove = async (repositoryRid: string, layout: string, path: string) => {
	await transaction(async () => {
		await pg`delete from artifacts_objects
		where repository_rid = ${repositoryRid} and layout = ${layout} and path = ${path}`;
		await pg`delete from artifacts_downloads
		where repository_rid = ${repositoryRid} and layout = ${layout} and path = ${path}`;
		await pg`delete from artifacts_consumer_downloads
		where repository_rid = ${repositoryRid} and layout = ${layout} and path = ${path}`;
	});
	npmVersions.delete(entryKey(repositoryRid, layout, path));
	consumerDownloads.delete(entryKey(repositoryRid, layout, path));
	downloads.delete(entryKey(repositoryRid, layout, path));
	return entries.delete(entryKey(repositoryRid, layout, path));
};

const entriesOf = (repositoryRid: string, layout?: string) =>
	[...entries.values()].filter(
		(entry) =>
			entry.repositoryRid === repositoryRid &&
			(layout === undefined || entry.layout === layout),
	);

const isKnown = (rid: string) => {
	if (repositories.has(rid)) return true;
	const type = byRid(rid)?.type;
	return type === "artifacts-repository" || type === "code-repository";
};

const transitiveBacking = (rid: string) => {
	const found = new Set([rid]);
	for (const current of found)
		for (const backing of repositories.get(current)?.backing ?? []) found.add(backing);
	found.delete(rid);
	return [...found];
};

const readable = async (rids: string[]) => {
	const allowed: string[] = [];
	for (const rid of rids) if ((await authorize(rid)).allowed) allowed.push(rid);
	return allowed;
};

const remoteRepositories = async (importer?: string) => {
	const candidates = [...repositories.values()].filter(({ rid, backing }) =>
		backing.length > 0 && !trashedRids.has(rid) && rid !== importer && !(importer && transitiveBacking(rid).includes(importer)));
	const visible = new Set(await readable(candidates.map(({ rid }) => rid)));
	return Promise.all(candidates.filter(({ rid }) => visible.has(rid)).map(async ({ rid, backing }) => {
		const contents = new Set([rid, ...await readable(transitiveBacking(rid))]);
		const stored = new Set([...entries.values()].filter((entry) => contents.has(entry.repositoryRid)).map(({ layout }) => layout));
		return {
			rid,
			metadata: {
				name: byRid(rid)?.name ?? rid,
				...(byRid(rid)?.description ? { description: byRid(rid)?.description } : {}),
				supportedLayouts: [...layouts, "files"].filter((layout) => stored.has(layout)).map((layout) => layout.toUpperCase()),
			},
			backingRepositoryRids: backing,
		};
	}));
};

export const repositoryInfo = (rid: string) => {
	const repository = repositories.get(rid);
	const resource = byRid(rid);
	if (!repository || resource?.type !== "artifacts-repository")
		return undefined;
	return { rid, name: resource.name, backing: repository.backing };
};

export const packageNames = (
	repositoryRid: string,
	layout: string,
	term?: string,
) => {
	const wanted = term?.toLowerCase() ?? "";
	const seen = new Map<string, { name: string; group: string | null }>();
	for (const entry of entriesOf(repositoryRid, layout.toLowerCase())) {
		if (!entry.name?.toLowerCase().includes(wanted)) continue;
		seen.set(`${entry.group ?? ""}:${entry.name}`, {
			name: entry.name,
			group: entry.group,
		});
	}
	return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
};

const packageTypes: Record<string, { layout: string; typename: string }> = {
	CONDA: { layout: "conda", typename: "CondaPackage" },
	PYPI: { layout: "pypi", typename: "PypiPackage" },
	DOCKER: { layout: "docker", typename: "DockerPackage" },
	MAVEN: { layout: "maven", typename: "MavenPackage" },
	NPM: { layout: "npm", typename: "NpmPackage" },
	FILES: { layout: "files", typename: "FilesPackage" },
};

const artifactId = (rid: string, layout: string, path: string) =>
	Buffer.from(`fossantir:Artifact:${rid}:${layout}:${path}`).toString("base64");

const condaParts = (entry: Entry) => {
	const segments = entry.path.split("/");
	const file = segments.at(-1) ?? "";
	const stem = file.replace(/\.(tar\.bz2|conda)$/, "");
	return {
		platform: segments.length > 1 ? segments[0] : "noarch",
		buildString: stem.split("-").at(-1) ?? null,
		extension: file.endsWith(".conda") ? "CONDA" : "TAR_BZ2",
	};
};

const entryArtifact = (entry: Entry) => {
	const base = {
		repositoryRid: entry.repositoryRid,
		namespace: "RELEASE",
		path: entry.path,
		size: entry.sizeBytes,
		createdAt: entry.createdAt,
		name: entry.name,
		version: entry.version,
		_id: artifactId(entry.repositoryRid, entry.layout, entry.path),
	};
	if (entry.layout === "conda")
		return {
			...base,
			__typename: "CondaArtifact",
			...condaParts(entry),
		};
	if (entry.layout === "maven")
		return { ...base, __typename: "MavenArtifact", group: entry.group };
	if (entry.layout === "pypi") return { ...base, __typename: "PypiArtifact" };
	if (entry.layout === "docker")
		return { ...base, __typename: "DockerArtifact", tag: entry.version };
	return { ...base, __typename: "FilesArtifact" };
};

const npmArtifacts = (rid: string, name: string) => {
	const packument = entries.get(entryKey(rid, "npm", name));
	if (!packument) return [];
	return (npmVersions.get(entryKey(rid, "npm", name)) ?? []).map((version) => {
		const tarball = [...entriesOf(rid, "npm")].find(
			(entry) =>
				entry.path.startsWith(`${name}/-/`) &&
				entry.path.endsWith(`-${version}.tgz`),
		);
		const path = tarball?.path ?? `${name}/-/${version}`;
		return {
			__typename: "NpmArtifact",
			repositoryRid: rid,
			namespace: "RELEASE",
			path,
			size: tarball?.sizeBytes ?? 0,
			createdAt: packument.createdAt,
			name,
			version,
			_id: artifactId(rid, "npm", path),
		};
	});
};

export const artifactPackage = (
	repositoryRid: string,
	layoutType: string,
	exactName: string,
) => {
	const type = packageTypes[layoutType];
	if (!type) return undefined;
	const colon = exactName.lastIndexOf(":");
	const group =
		type.layout === "maven" && colon > 0 ? exactName.slice(0, colon) : null;
	const name = group === null ? exactName : exactName.slice(colon + 1);
	const artifacts =
		type.layout === "npm"
			? npmArtifacts(repositoryRid, name)
			: entriesOf(repositoryRid, type.layout)
					.filter((entry) => entry.name === name && entry.group === group)
					.map(entryArtifact);
	return {
		__typename: type.typename,
		_id: artifactId(repositoryRid, type.layout, `package:${exactName}`),
		name,
		group,
		artifacts: artifacts.sort(
			(a, b) =>
				b.createdAt.localeCompare(a.createdAt) || a.path.localeCompare(b.path),
		),
	};
};

export const artifactPage = (
	pkg: NonNullable<ReturnType<typeof artifactPackage>>,
	args: Record<string, unknown>,
) => {
	if (pkg.__typename === "PypiPackage") return pkg.artifacts;
	const offset = Math.max(0, Number(args.pageToken) || 0);
	const size = Math.min(1000, Math.max(1, Number(args.pageSize) || 100));
	return {
		values: pkg.artifacts.slice(offset, offset + size),
		nextPageToken:
			offset + size < pkg.artifacts.length ? String(offset + size) : null,
	};
};

const overview = (repositoryRid: string) => ({
	layouts: layouts.map((layout) => ({
		layout,
		totalArtifacts: entriesOf(repositoryRid, layout).filter(
			(entry) => entry.name !== null,
		).length,
	})),
});

const errorResponse = (status: number, errorName: string, message: string) =>
	json(
		{
			errorCode: status === 404 ? "NOT_FOUND" : "INVALID_ARGUMENT",
			errorName,
			errorInstanceId: crypto.randomUUID(),
			parameters: { message },
		},
		{ status },
	);

const repositoryBody = (rid: string) => {
	const repository = repositories.get(rid);
	return {
		rid,
		type: repository ? "LOCAL" : "GENERIC",
		backingRepositoryRids: repository?.backing ?? [],
	};
};

const createRepository = async (body: Record<string, unknown>) => {
	const name = typeof body.name === "string" ? body.name.trim() : "";
	const parentRid = body.parentCompassRid;
	if (!name || name.length > 255)
		return errorResponse(
			400,
			"Artifacts:InvalidName",
			"invalid repository name",
		);
	const parent = typeof parentRid === "string" ? byRid(parentRid) : undefined;
	if (
		!parent ||
		(parent.type !== "compass-folder" && parent.type !== "compass-project")
	)
		return errorResponse(
			404,
			"Compass:NotFound",
			"parent folder not found",
		);
	await requireWrite(parent.rid);
	if (
		childrenOf(parent.rid).some(
			(child) => child.name.toLowerCase() === name.toLowerCase(),
		)
	)
		return errorResponse(409, "Compass:DuplicateName", "name already in use");
	const rid = `ri.artifacts.main.repository.${crypto.randomUUID()}`;
	const stamp = now();
	await pg`insert into artifacts_repositories (rid, backing_rids, created_by, created_at)
		values (${rid}, ${[]}, ${me.id}, ${stamp})`;
	repositories.set(rid, {
		rid,
		backing: [],
		createdBy: me.id,
		createdAt: stamp,
	});
	resources.push({
		rid,
		name,
		type: "artifacts-repository",
		parent: parent.rid,
		createdBy: me.id,
		createdAt: stamp,
		updatedAt: stamp,
	});
	return json({ artifactsRepositoryRid: rid });
};

const deleteRepository = async (rid: string) => {
	if (!repositories.has(rid))
		return errorResponse(404, "Artifacts:RepositoryNotFound", rid);
	await transaction(async () => {
		await pg`delete from artifacts_objects where repository_rid = ${rid}`;
		await pg`delete from artifacts_downloads where repository_rid = ${rid}`;
		await pg`delete from artifacts_consumer_downloads where repository_rid = ${rid}`;
		await pg`delete from artifacts_repositories where rid = ${rid}`;
	});
	repositories.delete(rid);
	for (const key of [...entries.keys()])
		if (key.startsWith(`${rid}\u0000`)) {
			entries.delete(key);
			downloads.delete(key);
			consumerDownloads.delete(key);
			npmVersions.delete(key);
		}
	const index = resources.findIndex((resource) => resource.rid === rid);
	if (index >= 0) resources.splice(index, 1);
	return json({});
};

const updateBacking = async (
	rid: string,
	body: unknown,
	mode: "replace" | "append",
) => {
	const repository = repositories.get(rid);
	if (!repository)
		return errorResponse(404, "Artifacts:RepositoryNotFound", rid);
	const payload = body as {
		backingRepositories?: unknown;
		backingRepositoryRids?: unknown;
	} | null;
	const requested = Array.isArray(body)
		? body
		: Array.isArray(payload?.backingRepositories)
			? payload.backingRepositories
			: Array.isArray(payload?.backingRepositoryRids)
				? payload.backingRepositoryRids
				: null;
	if (!Array.isArray(requested))
		return errorResponse(400, "Artifacts:InvalidBacking", "expected a list");
	const rids = requested
		.map((item) =>
			typeof item === "string"
				? item
				: typeof (item as { rid?: unknown })?.rid === "string"
					? (item as { rid: string }).rid
					: null,
		)
		.filter((item): item is string => item !== null && item !== rid);
	repository.backing = [
		...new Set(mode === "append" ? [...repository.backing, ...rids] : rids),
	];
	await pg`update artifacts_repositories set backing_rids = ${repository.backing} where rid = ${rid}`;
	return json({});
};

const recallsOf = (rid: string) =>
	Object.fromEntries(
		entriesOf(rid, "conda")
			.filter((entry) => entry.recalledAt !== null)
			.map((entry) => [
				entry.path,
				{ reason: entry.recalledReason ?? "", recalledAt: entry.recalledAt },
			]),
	);

const recallsDigest = () =>
	new Bun.CryptoHasher("sha256")
		.update(
			JSON.stringify(
				[...entries.values()]
					.filter((entry) => entry.recalledAt !== null)
					.map((entry) => [
						entry.repositoryRid,
						entry.layout,
						entry.path,
						entry.recalledReason,
						entry.recalledAt,
					])
					.sort(),
			),
		)
		.digest("hex");

const setRecall = async (
	rid: string,
	body: { packages?: unknown; reason?: unknown },
	recall: boolean,
) => {
	const packages = Array.isArray(body?.packages)
		? body.packages.filter((item): item is string => typeof item === "string")
		: [];
	const reason = typeof body?.reason === "string" ? body.reason : "";
	for (const path of packages) {
		const entry = entries.get(entryKey(rid, "conda", path));
		if (!entry) return errorResponse(404, "Artifacts:ArtifactNotFound", path);
	}
	const stamp = now();
	for (const path of packages) {
		const entry = entries.get(entryKey(rid, "conda", path)) as Entry;
		entry.recalledReason = recall ? reason : null;
		entry.recalledAt = recall ? stamp : null;
		await pg`update artifacts_objects set recalled_reason = ${entry.recalledReason}, recalled_at = ${entry.recalledAt}
			where repository_rid = ${rid} and layout = 'conda' and path = ${path}`;
	}
	return json({});
};

type NpmBody = {
	name?: string;
	versions?: Record<string, unknown>;
	"dist-tags"?: Record<string, string>;
	_attachments?: Record<string, { data?: string; content_type?: string }>;
};

const npmPublish = async (rid: string, name: string, body?: NpmBody) => {
	const versions = body?.versions;
	if (!versions || typeof versions !== "object")
		return errorResponse(400, "Artifacts:InvalidPackage", "missing versions");
	const existing = await read(rid, "npm", name);
	const previous = existing
		? JSON.parse(new TextDecoder().decode(existing))
		: {};
	const attachments = body?._attachments ?? {};
	const merged = {
		...previous,
		name: body.name ?? name,
		versions: { ...(previous.versions ?? {}), ...versions },
		"dist-tags": {
			...(previous["dist-tags"] ?? {}),
			...(body["dist-tags"] ?? {}),
		},
	};
	await store(
		rid,
		"npm",
		name,
		new TextEncoder().encode(JSON.stringify(merged)),
		"application/json",
	);
	npmVersions.set(entryKey(rid, "npm", name), Object.keys(merged.versions));
	for (const [file, attachment] of Object.entries(attachments)) {
		if (typeof attachment?.data !== "string") continue;
		await store(
			rid,
			"npm",
			`${name}/-/${file}`,
			new Uint8Array(Buffer.from(attachment.data, "base64")),
			safeType(attachment.content_type),
		);
	}
	return json({ ok: true });
};

export const npmPackageVersions = (rid: string, name: string) =>
	npmVersions.get(entryKey(rid, "npm", name)) ?? [];

export const publishNpmTarball = (
	rid: string,
	manifest: Record<string, unknown> & { name: string; version: string },
	tarball: Uint8Array,
	tarballUrl: string,
) => {
	const file = `${manifest.name.split("/").pop()}-${manifest.version}.tgz`;
	const integrity = `sha512-${createHash("sha512").update(tarball).digest("base64")}`;
	const shasum = createHash("sha1").update(tarball).digest("hex");
	return npmPublish(rid, manifest.name, {
		name: manifest.name,
		versions: {
			[manifest.version]: {
				...manifest,
				_id: `${manifest.name}@${manifest.version}`,
				dist: { tarball: `${tarballUrl}/${file}`, integrity, shasum },
			},
		},
		"dist-tags": { latest: manifest.version },
		_attachments: {
			[file]: {
				content_type: "application/octet-stream",
				data: Buffer.from(tarball).toString("base64"),
			},
		},
	});
};

const TOKEN_SECONDS = 3600;
const tokenKey = await signingKey();
const tokenSignature = (payload: string) =>
	createHmac("sha256", tokenKey)
		.update(`artifacts-token:${payload}`)
		.digest("base64url");

export const issueToken = (
	rid: string,
	layout: string,
	userId = currentUser().id,
	seconds = TOKEN_SECONDS,
) => {
	const payload = Buffer.from(
		JSON.stringify({
			r: rid,
			l: layout.toLowerCase(),
			u: userId,
			e: Date.now() + seconds * 1000,
			n: randomBytes(12).toString("base64url"),
		}),
	).toString("base64url");
	return `${payload}.${tokenSignature(payload)}`;
};

export const tokenValid = (
	value: string | null | undefined,
	rid: string,
	layout: string,
	userId = currentUser().id,
) => {
	const [payload, signature] = (value ?? "").split(".");
	if (!payload || !signature) return false;
	const expected = Buffer.from(tokenSignature(payload));
	const given = Buffer.from(signature);
	if (expected.length !== given.length || !timingSafeEqual(expected, given))
		return false;
	try {
		const claims = JSON.parse(Buffer.from(payload, "base64url").toString());
		return (
			claims.r === rid &&
			claims.l === layout.toLowerCase() &&
			claims.u === userId &&
			typeof claims.e === "number" &&
			claims.e > Date.now()
		);
	} catch {
		return false;
	}
};

const presentedToken = (req: Request) =>
	req.headers.get("x-artifacts-token") ??
	new URL(req.url).searchParams.get("token");

const requireToken = (req: Request, rid: string, layout: string) => {
	if (layout === "files") return undefined;
	if (tokenValid(presentedToken(req), rid, layout)) return undefined;
	if (
		layout === "npm" &&
		/^bearer\s+\S/i.test(req.headers.get("authorization") ?? "")
	)
		return undefined;
	return errorResponse(
		403,
		"Artifacts:InvalidToken",
		"publishing needs a current token from GET /repositories/{rid}/{layout}/token, sent as the x-artifacts-token header",
	);
};

const publish = async (
	req: Request,
	rid: string,
	layout: string,
	path: string,
) => {
	const type = req.headers.get("content-type") ?? "";
	if (layout === "npm" && path && !path.includes("/-/"))
		return npmPublish(rid, path, await req.json().catch(() => undefined));
	if (layout === "pypi" && type.startsWith("multipart/form-data")) {
		const form = await req.formData();
		const content = form.get("content");
		if (!(content instanceof File))
			return errorResponse(400, "Artifacts:InvalidPackage", "missing content");
		const entry = await store(
			rid,
			"pypi",
			content.name,
			new Uint8Array(await content.arrayBuffer()),
			"application/octet-stream",
		);
		return json({ rid, path: entry.path, sizeBytes: entry.sizeBytes });
	}
	if (!path)
		return errorResponse(400, "Artifacts:InvalidPath", "missing artifact path");
	const data = new Uint8Array(await req.arrayBuffer());
	const entry = await store(rid, layout, path, data, safeType(type));
	return json({ rid, path: entry.path, sizeBytes: entry.sizeBytes });
};

const download = async (req: Request, rid: string, layout: string, path: string) => {
	const headers = {
		"x-content-type-options": "nosniff",
		"content-security-policy": "default-src 'none'; sandbox",
		"content-disposition": "attachment",
	};
	const data = await read(rid, layout, path);
	const entry = entries.get(entryKey(rid, layout, path));
	if (data && entry) {
		await countDownload(rid, layout, path);
		return new Response(data, {
			headers: {
				...headers,
				"content-type":
					entry.contentType === "application/json"
						? entry.contentType
						: safeType(entry.contentType),
			},
		});
	}
	const ext = path.split(".").pop()?.toLowerCase() ?? "";
	if (layout !== "files" || !["png", "svg", "json"].includes(ext))
		return errorResponse(404, "Artifacts:ArtifactNotFound", "artifact not found");
	const body =
		ext === "png"
			? pixel
			: ext === "svg"
				? `<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>`
				: "{}";
	return new Response(body, { headers: { ...headers, "content-type": mime[ext] } });
};

const svc: Service = {
	name: "artifacts",
	prefix,
	handle: async ({ req, path, method, body }) => {
		const rest = path.slice(prefix.length);

		if (rest === "/admin/clearDeletedRepositories" && method === "POST") {
			if (!currentUser().isAdmin) return conjureErrorResponse("PERMISSION_DENIED");
			const rows = await pg`select rid from artifacts_repositories`;
			const deleted = rows.filter(row => trashedRids.has(row.rid));
			for (const row of deleted) await deleteRepository(row.rid);
			return json({ clearedRepositoryRids: deleted.map(row => row.rid) });
		}
		if (rest === "/admin/container-registry" && method === "GET") {
			const configured = await kvGet<string>("artifacts", "container-registry");
			return json(configured ?? new URL(req.url).host);
		}
		if (rest === "/experimental-namespace-config" && method === "GET") {
			return json(await namespaceConfig());
		}

		const dockerRecall = /^\/docker\/recalls\/(recall|unrecall|status)$/.exec(rest);
		if (dockerRecall && method === "POST") {
			const input = await body();
			const artifact = input?.artifact ?? input;
			const rid = artifact?.repositoryRid;
			const image = artifact?.imageId;
			if (typeof rid !== "string" || typeof image?.name !== "string" || typeof image.version !== "string")
				return errorResponse(400, "Artifacts:InvalidRequest", "repositoryRid and imageId required");
			await assertAccess(rid);
			const entry = entriesOf(rid, "docker").find((item) => item.name === image.name && item.version === image.version);
			if (!entry) return errorResponse(404, "Artifacts:ArtifactNotFound", image.name);
			if (dockerRecall[1] === "status") {
				const [stored] = await pg`select recalled_at, recalled_reason from artifacts_objects where repository_rid = ${rid} and layout = 'docker' and path = ${entry.path}`;
				if (!stored) return errorResponse(404, "Artifacts:ArtifactNotFound", image.name);
				return json({ recalled: stored.recalled_at !== null, recalledAt: stored.recalled_at, reason: stored.recalled_reason });
			}
			await requireWrite(rid);
			const recall = dockerRecall[1] === "recall";
			if (recall && typeof input.reason !== "string") return errorResponse(400, "Artifacts:InvalidRequest", "reason required");
			const recalledAt = recall ? now() : null;
			const reason = recall ? input.reason : null;
			await pg`update artifacts_objects set recalled_reason = ${reason}, recalled_at = ${recalledAt} where repository_rid = ${rid} and layout = 'docker' and path = ${entry.path}`;
			entry.recalledAt = recalledAt;
			entry.recalledReason = reason;
			return new Response(null, {status: 204});
		}

		if (rest === "/artifact/search" && method === "PUT")
			return json({ artifacts: [] });

		if (rest === "/artifact/load_many" && method === "PUT")
			return json({ artifacts: {} });

		if (rest === "/ids-to-delete" && method === "PUT") {
			const ids = await body();
			if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string"))
				return json({ artifactIds: [], requested: Array.isArray(ids) ? ids : [] });
			return idsToDelete(ids);
		}

		if (method === "POST" && (rest === "/repositories/release/pypi/info/bulk-project-files" || rest === "/repositories/release/pypi/info/bulk-project-files-v2")) {
			const input = await body();
			if (typeof input?.projectName !== "string" || !Array.isArray(input?.repositories) || input.repositories.some((rid: unknown) => typeof rid !== "string")) return invalidArgument();
			const response: Record<string, Array<{ fileName: string; version: string | null; size: number }>> = {};
			const normalized = input.projectName.toLowerCase().replace(/[-_.]+/g, "-");
			for (const rid of input.repositories) {
				await assertAccess(rid);
				response[rid] = entriesOf(rid, "pypi").filter((entry) => entry.name?.toLowerCase().replace(/[-_.]+/g, "-") === normalized).map((entry) => ({ fileName: entry.path, version: entry.version, size: entry.sizeBytes }));
			}
			return json({ response });
		}
		if (rest === "/repositories" && method === "PUT")
			return createRepository(await body());
		if (rest === "/repositories" && method === "POST") {
			const rids = await body();
			return json(
				(Array.isArray(rids) ? rids : [])
					.filter(
						(rid): rid is string => typeof rid === "string" && isKnown(rid),
					)
					.map(repositoryBody),
			);
		}
		if (rest === "/repositories/remote" && method === "GET")
			return json({ repositories: await remoteRepositories() });
		if (rest === "/repositories/bulkIsArtifactRecalledFromAllRepositories" && method === "POST") {
			const input = await body();
			if (!Array.isArray(input?.condaLocators) || input.condaLocators.some((locator: unknown) => typeof locator !== "string")) return conjureErrorResponse("INVALID_ARGUMENT");
			const locators: string[] = input.condaLocators;
			const requested = input.repositoryRids;
			if (requested !== undefined && (!Array.isArray(requested) || requested.some((rid: unknown) => typeof rid !== "string"))) return invalidArgument();
			const repositoryRids: string[] = [];
			for (const rid of new Set<string>(requested ?? repositories.keys())) {
				if (requested !== undefined) await assertAccess(rid);
				else if (!(await authorize(rid)).allowed) continue;
				repositoryRids.push(rid);
			}
			const stored = await pg`select path, recalled_at from artifacts_objects where layout = 'conda' and repository_rid = any(${repositoryRids}::text[])`;
			const recalled = new Map<string, boolean>();
			for (const { path, recalled_at } of stored) {
				for (const key of new Set([path, identify("conda", path).name])) {
					if (key !== null) recalled.set(key, recalled.get(key) !== false && recalled_at !== null);
				}
			}
			const packageRecallStatus = Object.fromEntries(locators.map((locator) => [locator, { type: recalled.get(locator) ? "recalled" : "notRecalled" }]));
			return json({ packageRecallStatus });
		}
		if (rest === "/repositories/getRestrictedRepositoriesAndProxiesForEnrollment" && method === "POST") {
			const input = await body();
			const enrollment = typeof input === "string" ? input : (input?.enrollmentRid ?? enrollmentRid);
			const requested = Array.isArray(input) ? input : (input?.repositoryRids ?? [...repositories.keys()]);
			if (typeof enrollment !== "string" || !Array.isArray(requested) || requested.some((rid) => typeof rid !== "string")) return invalidArgument();
			const { enrollments } = await readEnrollments();
			if (!Object.hasOwn(enrollments, enrollment)) return resourceNotFound("Default:NotFound", { enrollmentRid: enrollment });
			const organizations = new Set(enrollments[enrollment].organizations);
			const visible: string[] = [];
			for (const rid of new Set<string>(requested)) {
				if (!repositories.has(rid) || !organizations.has(organizationOf(rid) ?? org.rid) || !(await authorize(rid)).allowed) continue;
				visible.push(rid);
			}
			return json({ repositories: visible.map(repositoryBody), proxies: [] });
		}
		const recalledMatch = /^\/repositories\/isArtifactRecalledFromAllRepositories\/([^/]+)$/.exec(rest);
		if (recalledMatch && method === "POST") {
			const input = await body();
			const packageName = decodeURIComponent(recalledMatch[1]);
			const rids = Array.isArray(input) ? input.map(String) : (Array.isArray(input?.repositoryRids) ? input.repositoryRids.map(String) : undefined);
			for (const rid of rids ?? []) await assertAccess(rid);
			const readable = rids ?? [...repositories.keys()].filter(await readabilityFor());
			const relevant = readable.flatMap((rid: string) => entriesOf(rid, "conda").filter((entry) => entry.name === packageName || entry.path === packageName));
			return json(relevant.length > 0 && relevant.every((entry) => entry.recalledAt !== null));
		}
		if (rest === "/repositories/recalledArtifactsHash" && method === "GET")
			return json(recallsDigest());

		const contents = rest.match(
			/^\/repositories\/([^/]+)\/contents\/([^/]+)\/(.*)$/,
		);
		if (contents) {
			const rid = decodeURIComponent(contents[1]);
			const tail = contents[3];
			if (tail.split("/")[0].toLowerCase() !== "files" && !isKnown(rid))
				return errorResponse(404, "Artifacts:RepositoryNotFound", rid);
			const recall = tail.match(/^recall\/conda(?:\/(recall|unrecall))?$/);
			if (recall) {
				if (method === "GET" && !recall[1])
					return json({ recalls: recallsOf(rid) });
				if (method === "POST" && recall[1])
					return setRecall(rid, await body(), recall[1] === "recall");
			}
			const slash = tail.indexOf("/");
			const layout = (slash < 0 ? tail : tail.slice(0, slash)).toLowerCase();
			const artifactPath =
				slash < 0 ? "" : decodeURIComponent(tail.slice(slash + 1));
			if (method === "PUT" || method === "POST") {
				await requireWrite(rid);
				const denied = requireToken(req, rid, layout);
				if (denied) return denied;
				return publish(req, rid, layout, artifactPath);
			}
			if (method === "DELETE") {
				await requireWrite(rid);
				const denied = requireToken(req, rid, layout);
				if (denied) return denied;
				await remove(rid, layout, artifactPath);
				return json({});
			}
			if (method === "GET" && artifactPath === "")
				return json(
					entriesOf(rid, layout).map((entry) => ({
						rid,
						path: entry.path,
						sizeBytes: entry.sizeBytes,
					})),
				);
			if (method === "GET") return download(req, rid, layout, artifactPath);
		}

		const repository = rest.match(/^\/repositories\/([^/]+)(?:\/(.*))?$/);
		if (!repository) return undefined;
		const rid = decodeURIComponent(repository[1]);
		const tail = repository[2];

		if (tail === undefined) {
			if (method === "DELETE") return deleteRepository(rid);
			if (method !== "GET") return undefined;
			if (!isKnown(rid))
				return errorResponse(404, "Artifacts:RepositoryNotFound", rid);
			return json(repositoryBody(rid));
		}
		if (method === "POST" && (tail === "clone" || tail === "getOrCreateClone")) {
			const source = repositories.get(rid);
			if (!source) return errorResponse(404, "Artifacts:RepositoryNotFound", rid);
			await assertAccess(rid);
			await requireWrite("ri.compass.main.folder.home");
			const cloneKey = `${currentUser().id}:${rid}`;
			const existing = await kvGet<string>("artifacts-clones", cloneKey);
			if (tail === "getOrCreateClone" && existing && repositories.has(existing)) return json(repositoryBody(existing));
			const name = `${byRid(rid)?.name ?? "repository"} clone ${crypto.randomUUID().slice(0, 8)}`;
			const created = await createRepository({ name, parentCompassRid: "ri.compass.main.folder.home" });
			if (created.status >= 400) return created;
			const cloneRid = (await created.clone().json()).artifactsRepositoryRid as string;
			await updateBacking(cloneRid, [rid], "replace");
			for (const entry of entriesOf(rid)) {
				const content = await read(rid, entry.layout, entry.path);
				if (!content) continue;
				const copied = await store(cloneRid, entry.layout, entry.path, content, entry.contentType);
				copied.recalledAt = entry.recalledAt;
				copied.recalledReason = entry.recalledReason;
				await pg`update artifacts_objects set recalled_at = ${copied.recalledAt}, recalled_reason = ${copied.recalledReason} where repository_rid = ${cloneRid} and layout = ${entry.layout} and path = ${entry.path}`;
				if (entry.layout === "npm") npmVersions.set(entryKey(cloneRid, "npm", entry.path), [...(npmVersions.get(entryKey(rid, "npm", entry.path)) ?? [])]);
			}
			await flush();
			await kvSet("artifacts-clones", cloneKey, cloneRid);
			return json(repositoryBody(cloneRid));
		}
		if (!isKnown(rid))
			return errorResponse(404, "Artifacts:RepositoryNotFound", rid);
		if (method === "POST" && tail === "updateBacking")
			return updateBacking(rid, await body(), "replace");
		if (method === "POST" && tail === "appendBacking")
			return updateBacking(rid, await body(), "append");
		if (method !== "GET") return undefined;
		if (tail === "remote") return json({ repositories: await remoteRepositories(rid) });
		if (tail === "backingRepositoriesWithTransitives")
			return json(await readable(transitiveBacking(rid)));
		if (tail === "restrictedBackingRepositoriesAndProxies")
			return json({ repositories: [], proxies: [] });
		const parts = tail.split("/");
		if (parts.length === 2 && parts[1] === "token") {
			await requireWrite(rid);
			return json({
				token: issueToken(rid, parts[0]),
			});
		}
		if (parts.length === 2 && parts[1] === "prefetchStatus")
			return json({ status: "COMPLETE" });
		if (parts.length === 2) {
			if (![...layouts, "files"].includes(parts[0].toLowerCase())) return invalidArgument("Artifacts:InvalidRequest", { layout: parts[0] });
			const operation = new Map([["READ", READ], ["WRITE", WRITE]]).get(parts[1].toUpperCase());
			if (!operation) return invalidArgument("Artifacts:InvalidRequest", { permissionType: parts[1] });
			return json((await authorize(rid, operation)).allowed);
		}
		return undefined;
	},
};

export const artifactsSearch: Service = {
	name: "artifactsSearch",
	prefix: searchPrefix,
	handle: async ({ path, method, body }) => {
		const overviewMatch = path
			.slice(searchPrefix.length)
			.match(/^\/artifacts\/v0\/([^/]+)\/overview$/);
		if (overviewMatch && method === "GET") {
			const rid = decodeURIComponent(overviewMatch[1]);
			if (!isKnown(rid))
				return errorResponse(404, "Artifacts:RepositoryNotFound", rid);
			await assertAccess(rid);
			return json(overview(rid));
		}
		if (
			method === "POST" &&
			path === `${searchPrefix}/artifacts/v0/search-names`
		) {
			const request = await body();
			const layout = String(request?.searchType ?? "").toLowerCase();
			if (typeof request?.repositoryRid !== "string")
				return errorResponse(
					400,
					"Artifacts:InvalidRequest",
					"repositoryRid required",
				);
			await assertAccess(request.repositoryRid);
			const names = packageNames(
				request.repositoryRid,
				layout,
				typeof request.name === "string" ? request.name : undefined,
			).map((item) =>
				layout === "maven"
					? { type: "maven", maven: { group: item.group, name: item.name } }
					: { type: layout, [layout]: { name: item.name } },
			);
			return json({ names });
		}
		const search = path === `${searchPrefix}/artifacts/v0/search`;
		const versions = path === `${searchPrefix}/artifacts/v0/artifact/versions`;
		if (method === "POST" && (search || versions)) {
			const request = (await body()) ?? {};
			const repositoryRid = request.repositoryRid;
			const layout = String(request.searchType ?? request.layout ?? request.artifact?.type ?? "").toLowerCase();
			const artifact = request.artifact?.[layout] ?? request.artifact ?? request;
			const name = typeof artifact.name === "string" ? artifact.name : "";
			const offset = Math.max(0, Number(request.pageToken) || 0);
			const limit = Math.min(500, Math.max(1, Number(request.limit ?? request.pageSize) || 100));
			if (typeof repositoryRid === "string") await assertAccess(repositoryRid);
			const available = typeof repositoryRid === "string" && isKnown(repositoryRid);
			const rows = !available ? [] : versions
				? artifactPackage(repositoryRid, layout.toUpperCase(), artifact.group ? `${artifact.group}:${name}` : name)?.artifacts ?? []
				: layouts.filter((candidate) => !layout || candidate === layout).flatMap((candidate) =>
					packageNames(repositoryRid, candidate, name || (typeof request.query === "string" ? request.query : undefined)).map((pkg) => ({ ...pkg, repositoryRid, layout: candidate })),
				);
			const items = rows.slice(offset, offset + limit);
			return json({ [versions ? "versions" : "results"]: items, data: items, items, nextPageToken: offset + limit < rows.length ? String(offset + limit) : null });
		}
		return undefined;
	},
};

export const externalArtifacts: Service = {
	name: "external-artifacts",
	prefix: "/ai-fde/api/experimental-namespace-config",
	handle: async ({ path, method, body }) => {
		if (path === "/ai-fde/api/experimental-namespace-config" && method === "GET")
			return json(await namespaceConfig());
		if (path === "/ai-fde/api/ids-to-delete" && method === "PUT")
			return idsToDelete(await body());
		return undefined;
	},
};

export const externalArtifactDeletion: Service = {
	name: "external-artifact-deletion",
	prefix: "/ai-fde/api/ids-to-delete",
	handle: externalArtifacts.handle,
};

export default svc;
