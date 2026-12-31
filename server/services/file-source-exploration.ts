import { kvSet } from "../db";
import { invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { type Entry, familyKind } from "../lib/family/core";
import { globMatcher } from "../lib/family/files";
import "../lib/family/kinds";
import { json, type Service } from "../router";
import { magritteSourceOf } from "./magritte-coordinator";

const prefix = "/magritte-coordinator/api/explore/file-based";
const nodeOf = (entry: Entry) => ({
	locator: { pathComponents: entry.path.split("/").filter(Boolean) },
	isDirectory: entry.kind === "directory",
	name: entry.name,
	sizeInBytes: entry.size,
	lastModifiedTime: entry.modifiedAt,
	size: entry.size,
	modifiedAt: entry.modifiedAt,
});

export default {
	name: "file-source-exploration",
	prefix,
	async handle({ method, path, body }) {
		const match = /^\/([^/]+)\/(get-files|preview-filtered-files)(\/v2)?$/.exec(path.slice(prefix.length));
		if (method !== "POST" || !match) return undefined;
		const sourceId = decodeURIComponent(match[1]);
		const source = magritteSourceOf(sourceId);
		if (!source) return resourceNotFound(undefined, { sourceId });
		const user = currentUser();
		if (!user.isAdmin && source.createdBy !== user.id) return permissionDenied(undefined, { sourceId });
		const family = familyKind(source.sourceType);
		if (!family || !["files", "object-store", "file-transfer"].includes(family.category)) return invalidArgument("SourceExploration:UnsupportedExplorationRequest", { sourceId });
		const input = (await body()) ?? {};
		const components = input.root?.pathComponents ?? [];
		if (!Array.isArray(components) || components.some((value) => typeof value !== "string" || value === ".." || value === "." || /[/\\]/.test(value) || value.includes("\0"))) return invalidArgument();
		const filters = input.filters ?? [];
		if (!Array.isArray(filters)) return invalidArgument();
		const patterns: { test: (value: string) => boolean }[] = [];
		for (const filter of filters) {
			const pattern = filter?.processor?.pattern;
			if (typeof pattern !== "string") return invalidArgument("SourceExploration:UnsupportedExplorationRequest");
			patterns.push(globMatcher(pattern));
		}
		try {
			const root = components.join("/");
			const entries = await family.explore(source.config, root);
			const preview = match[2] === "preview-filtered-files";
			let visitedCount = 0;
			const walk = async (entries: Entry[], depth: number): Promise<Entry[]> => {
				visitedCount += entries.length;
				if (depth > 8 || visitedCount > 10000) throw new Error("Exploration limit exceeded");
				const files: Entry[] = [];
				for (const entry of entries) {
					if (entry.kind !== "directory") files.push(entry);
					else {
						if (depth === 8 || visitedCount >= 10000) throw new Error("Exploration limit exceeded");
						files.push(...await walk(await family.explore(source.config, entry.path), depth + 1));
					}
				}
				return files;
			};
			const visited = preview ? await walk(entries, 0) : entries;
			const nodes = visited.filter((entry) => !preview || patterns.every((pattern) => pattern.test(entry.path))).map(nodeOf);
			await kvSet("exploration-readiness", sourceId, { ready: true, sourceId, lastExploredAt: new Date().toISOString() });
			const output = { nodes, visited: visited.length };
			return json(match[3] ? { type: "ok", ok: output } : output);
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			return match[3] ? json({ type: "err", err: { message } }) : invalidArgument("SourceExploration:FileTreeExplorationFailed", { message });
		}
	},
} satisfies Service;
