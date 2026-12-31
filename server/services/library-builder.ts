import { kvGet, kvSet, migrate, pg, transaction } from "../db";
import { authorize, governedRid, READ, WRITE } from "../lib/access";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";
import { mergeContent } from "./_eddie-merge";

const prefix = "/ai-fde/api/library-builder/v1";
type Obj = Record<string, any>;
type Library = { details: Obj; settings: Obj; sandboxes: Record<string, Obj>; versions: Record<string, Obj>; versionOrder?: string[]; heartbeats: Record<string, Record<string, Obj>>; ownerId?: string };
const namespace = "library-builder";
const missing = () => json({ errorCode: "NOT_FOUND", errorName: "Default:NotFound" }, 404);
const invalid = () => json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
const conflict = (errorName = "Default:Conflict") => json({ errorCode: "CONFLICT", errorName }, 409);
const settingsView = ({ settings: { version, ...settings } }: Library) => ({ settings: { protectedSandboxes: [], ...settings }, latestVersion: version });
const newId = () => crypto.randomUUID();
const emptySnapshot = () => ({ expressions: [], transforms: [], arguments: {} });
const permitted = async (library: Library, operation: string) => {
	const user = currentUser();
	if (user.isAdmin || library.ownerId === user.id) return true;
	const parent = typeof library.details?.parentFolder === "string" ? library.details.parentFolder : undefined;
	if (!parent || !governedRid(parent)) return false;
	return (await authorize(parent, operation)).allowed;
};

export const libraryPermits = async (rid: string, operation = READ) => {
	const library = await kvGet<Library>(namespace, rid);
	if (!library) return undefined;
	return permitted(library, operation);
};

export const libraryRecordAllowed = async (libraryRid: string, ownerId: string | undefined, operation: string) => {
	const permits = await libraryPermits(libraryRid, operation);
	if (permits !== undefined) return permits;
	const user = currentUser();
	return !ownerId || ownerId === user.id || user.isAdmin;
};

export const loadLibrary = async (rid: string, operation = READ) => {
	const library = await kvGet<Library>(namespace, rid);
	if (!library) return undefined;
	return (await permitted(library, operation)) ? library : undefined;
};

const load = (rid: string) => kvGet<Library>(namespace, rid);
export const lockLibrary = async (rid: string, operation: string, fn: (library: Library) => Promise<Response>) => {
	await migrate();
	return transaction(async () => {
		await pg`select pg_advisory_xact_lock(hashtext(${namespace}), hashtext(${rid}))`;
		const library = await load(rid);
		if (!library || !(await permitted(library, operation))) return missing();
		return fn(library);
	});
};
const save = (rid: string, library: Library) => kvSet(namespace, rid, library);
const versionOrder = (library: Library): string[] =>
	library.versionOrder ?? Object.values(library.versions)
		.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.versionId.localeCompare(b.versionId))
		.map((version) => version.versionId);
const addVersion = (library: Library, version: Obj & { versionId: string }) => {
	library.versionOrder = versionOrder(library);
	library.versions[version.versionId] = version;
	library.versionOrder.push(version.versionId);
};
const reachable = (library: Library, from: string, links = ["parentVersionId", "mergedFrom"]) => {
	const seen = new Set([from]);
	for (const id of seen) for (const link of links) if (library.versions[id]?.[link]) seen.add(library.versions[id][link]);
	return seen;
};
const mergeBaseOf = (library: Library, target: string, head: string) => {
	const ancestors = reachable(library, target);
	return [...reachable(library, head)].find((id) => ancestors.has(id));
};
const bundle = (library: Library, sandbox: Obj) => ({ sandbox, version: library.versions[sandbox.version], snapshot: library.versions[sandbox.version]?.snapshot });

const mergedSnapshot = (library: Library, baseVersion: string, headVersion: string) => {
	const common = mergeBaseOf(library, baseVersion, headVersion);
	if (!common) return { snapshot: undefined, conflicts: ["snapshot"], common };
	const wrapped = (id: string) => ({ snapshot: library.versions[id].snapshot });
	const { value, conflicts } = mergeContent(wrapped(common), wrapped(baseVersion), wrapped(headVersion));
	return { snapshot: value.snapshot as Obj, conflicts: conflicts.map((path) => path.replace(/^\.snapshot\.?/, "")), common };
};

export const mergeConflicts = (library: Library, base: Obj, head: Obj) => mergedSnapshot(library, base.version, head.version).conflicts;

export const headContributors = (library: Library, base: Obj, head: Obj) => {
	const merged = reachable(library, base.version);
	const added = [...reachable(library, head.version, ["parentVersionId", "mergedFrom", "rebasedFrom"])].filter((id) => !merged.has(id));
	return new Set<string>(added.flatMap((id) => library.versions[id]?.createdBy ?? []));
};

export const mergeSandboxes = async (rid: string, library: Library, base: Obj, head: Obj, message: string) => {
	const { snapshot, common } = mergedSnapshot(library, base.version, head.version);
	if (common === base.version) base.version = head.version;
	else if (common !== head.version) {
		const versionId = newId();
		addVersion(library, { versionId, snapshot, backends: library.versions[head.version].backends, parentVersionId: base.version, mergedFrom: head.version, message, createdBy: currentUser().id, createdAt: new Date().toISOString() });
		base.version = versionId;
	}
	await save(rid, library);
	return bundle(library, base);
};

export default {
	name: "library-builder",
	prefix,
	async handle({ path, method, body, url }) {
		const parts = path.slice(prefix.length).split("/").filter(Boolean).map(decodeURIComponent);
		if (method === "POST" && parts.join("/") === "create") {
			const input = await body();
			if (typeof input.name !== "string" || !input.name.trim()) return invalid();
			const rid = `ri.library-builder.main.library.${newId()}`;
			const versionId = newId();
			const sandbox = { id: newId(), name: "master", version: versionId, isArchived: false };
			const details = { rid, name: input.name, parentFolder: input.parentFolder, initialBackendTypes: input.initialBackendTypes ?? [] };
			const library: Library = { ownerId: currentUser().id, details, settings: { version: 1 }, sandboxes: { [sandbox.id]: sandbox }, versions: { [versionId]: { versionId, snapshot: emptySnapshot(), backends: details.initialBackendTypes, createdAt: new Date().toISOString() } }, heartbeats: {} };
			await migrate();
			await save(rid, library);
			return json({ libraryDetails: details, initialSandbox: sandbox });
		}
		if (method === "POST" && parts.join("/") === "get/by-rids") {
			const input = await body();
			const rids = Array.isArray(input.rids) ? input.rids : Array.isArray(input.libraryRids) ? input.libraryRids : [];
			const libraries = (await Promise.all(rids.map((rid: string) => loadLibrary(rid)))).filter(Boolean).map((library) => library!.details);
			return json({ libraries });
		}
		if (method === "PUT" && parts.join("/") === "sandboxes/get-with-snapshot") {
			const input = await body();
			const library = await loadLibrary(String(input.libraryRid));
			const sandbox = library?.sandboxes[String(input.sandboxId)];
			return library && sandbox ? json(bundle(library, sandbox)) : missing();
		}
		const rid = parts[0];
		if (!rid) return undefined;
		const action = parts.slice(1).join("/");
		if (method === "GET") {
			const library = await loadLibrary(rid);
			if (!library) return missing();
			if (!action) return json(library.details);
			if (action === "settings") return json(settingsView(library));
			if (action === "sandboxes/get/all") return json({ sandboxes: Object.values(library.sandboxes) });
			if (action === "versions/history") {
				const versions = versionOrder(library).toReversed().map((id) => library.versions[id]);
				const start = url.searchParams.get("versionId");
				const index = start ? versions.findIndex((v) => v.versionId === start) : 0;
				const limit = Math.max(1, Math.min(100, Number(url.searchParams.get("limit")) || 50));
				return json({ versions: versions.slice(Math.max(index, 0), Math.max(index, 0) + limit) });
			}
			if (parts[1] === "versions" && parts.length === 3) return library.versions[parts[2]] ? json(library.versions[parts[2]]) : missing();
			if (parts[1] === "sandboxes" && parts[3] === "heartbeats" && parts[4] === "session-heartbeats" && parts.length === 5) return library.sandboxes[parts[2]] ? json({ heartbeats: Object.values(library.heartbeats[parts[2]] ?? {}) }) : missing();
			return undefined;
		}
		return lockLibrary(rid, WRITE, async (library) => {
			const input = await body();
			if (method === "POST" && action === "settings") {
				if (input.expectedCurrentVersion != null && input.expectedCurrentVersion !== library.settings.version) return conflict();
				library.settings = { ...input.newSettings, version: library.settings.version + 1 };
				await save(rid, library);
				return json(settingsView(library));
			}
			if (method === "POST" && action === "sandboxes/create") {
				if (typeof input.name !== "string" || !input.name.trim()) return invalid();
				const fromSandbox = input.fromSandbox && library.sandboxes[input.fromSandbox];
				const version = input.fromVersion ?? fromSandbox?.version ?? Object.values(library.sandboxes)[0]?.version;
				if (!library.versions[version]) return missing();
				const sandbox = { id: newId(), name: input.name, version, isArchived: false, branchConfig: input.branchConfig };
				library.sandboxes[sandbox.id] = sandbox;
				await save(rid, library);
				return json({ sandbox });
			}
			if (method === "POST" && action === "sandboxes/archive") {
				if (!Array.isArray(input.sandboxesToArchive)) return invalid();
				if (input.sandboxesToArchive.some((id: string) => !Object.hasOwn(library.sandboxes, id))) return missing();
				for (const id of input.sandboxesToArchive) library.sandboxes[id].isArchived = true;
				await save(rid, library);
				return json({ sandboxes: input.sandboxesToArchive.map((id: string) => library.sandboxes[id]) });
			}
			if (method === "PUT" && action === "sandboxes-with-sandboxes") {
				const ids = input.sandboxIds ?? input.sandboxes;
				if (!Array.isArray(ids)) return invalid();
				return json({ sandboxes: ids.filter((id: string) => library.sandboxes[id]).map((id: string) => bundle(library, library.sandboxes[id])) });
			}
			if (parts[1] !== "sandboxes" || !parts[2]) return undefined;
			const sandbox = Object.hasOwn(library.sandboxes, parts[2]) ? library.sandboxes[parts[2]] : undefined;
			if (!sandbox) return missing();
			const isProtected = library.settings.protectedSandboxes?.includes(sandbox.id);
			if (method === "POST" && parts.length === 4 && isProtected && ["fast-forward", "rebase", "hard-reset"].includes(parts[3]))
				return conflict("PipelineBuilder:SandboxIsProtected");
			if (method === "POST" && parts[3] === "push" && parts.length === 4) {
				if (sandbox.isArchived) return conflict("PipelineBuilder:SandboxIsArchived");
				if (isProtected) return conflict("PipelineBuilder:SandboxIsProtected");
				if (input.currentVersionId !== sandbox.version) return conflict("LibraryBuilder:LibraryBuilderEditConflict");
				if (!input.librarySnapshot || typeof input.librarySnapshot !== "object") return invalid();
				const versionId = newId();
				addVersion(library, { versionId, snapshot: input.librarySnapshot, backends: input.backends ?? library.versions[sandbox.version]?.backends, parentVersionId: sandbox.version, message: input.message, createdBy: currentUser().id, createdAt: new Date().toISOString() });
				sandbox.version = versionId;
				await save(rid, library);
				return json(bundle(library, sandbox));
			}
			if (method === "POST" && parts[3] === "fast-forward" && parts.length === 4) {
				if (input.currentVersionId !== sandbox.version) return conflict();
				const target = input.versionToFastForwardTo;
				if (!library.versions[target]) return missing();
				let cursor: string | undefined = target;
				const visited = new Set<string>();
				while (cursor && cursor !== sandbox.version && !visited.has(cursor)) {
					visited.add(cursor);
					cursor = library.versions[cursor]?.parentVersionId;
				}
				if (cursor !== sandbox.version) return conflict();
				sandbox.version = target;
				await save(rid, library);
				return json(bundle(library, sandbox));
			}
			if (method === "POST" && parts[3] === "rebase" && parts.length === 4) {
				if (input.currentVersionId !== sandbox.version) return conflict();
				const target = library.versions[input.versionToRebaseOnto];
				if (!target) return missing();
				const head = library.versions[sandbox.version];
				const common = mergeBaseOf(library, target.versionId, head.versionId);
				if (!common) return conflict();
				const base = library.versions[common].snapshot;
				const snapshot: Obj = {};
				for (const key of new Set([...Object.keys(base), ...Object.keys(head.snapshot), ...Object.keys(target.snapshot)])) {
					const localChanged = JSON.stringify(head.snapshot[key]) !== JSON.stringify(base[key]);
					const remoteChanged = JSON.stringify(target.snapshot[key]) !== JSON.stringify(base[key]);
					if (localChanged && remoteChanged && JSON.stringify(head.snapshot[key]) !== JSON.stringify(target.snapshot[key])) return conflict();
					const value = localChanged ? head.snapshot[key] : target.snapshot[key];
					if (value !== undefined) snapshot[key] = value;
				}
				const versionId = newId();
				addVersion(library, { versionId, snapshot, backends: head.backends, parentVersionId: target.versionId, rebasedFrom: head.versionId, createdBy: currentUser().id, createdAt: new Date().toISOString() });
				sandbox.version = versionId;
				await save(rid, library);
				return json(bundle(library, sandbox));
			}
			if (method === "POST" && parts[3] === "hard-reset" && parts.length === 4) {
				if (input.currentVersionId !== sandbox.version) return conflict();
				if (!library.versions[input.versionToResetTo]) return missing();
				sandbox.version = input.versionToResetTo;
				await save(rid, library);
				return json(bundle(library, sandbox));
			}
			if (method === "POST" && parts[3] === "session" && parts[4] && parts[5] === "session-heartbeat" && parts.length === 6) {
				library.heartbeats[sandbox.id] ??= {};
				library.heartbeats[sandbox.id][parts[4]] = { sessionId: parts[4], heartbeatType: input, lastHeartbeat: new Date().toISOString() };
				await save(rid, library);
				return json(library.heartbeats[sandbox.id][parts[4]]);
			}
			return undefined;
		});
	},
} satisfies Service;
