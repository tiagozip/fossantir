import { codePathContents } from "../lib/code-files";
import {
	branchList,
	commitOf,
	createBranch,
	createTag,
	defaultBranchOf,
	deleteBranch,
	deleteTag,
	diffFiles,
	dropRepository,
	EMPTY_HASH,
	filesAt,
	hasHistory,
	headOf,
	log,
	resolve,
	setDefaultBranch,
	setSetting,
	settingsOf,
	shortRef,
	tagList,
} from "../lib/code-repo";
import { dropSecurityMode, newViolations } from "../lib/code-security";
import { authorize, deniedResponse, READ, WRITE } from "../lib/access";
import { conflict, invalidArgument, resourceNotFound } from "../lib/conjure";
import { handleGit } from "../lib/git-transport";
import { blameRows, lookupFor } from "../lib/code-history";
import "../lib/code-seed";
import { byRid, me, now, type Resource, resources } from "../lib/store";
import { safeRegex } from "../lib/safe-regex";
import { json, type Service } from "../router";

const prefix = "/stemma/api";

const repoOf = (r: Resource) => ({
	rid: r.rid,
	name: r.name,
	description: r.description ?? null,
	defaultBranch: `refs/heads/${defaultBranchOf(r.rid)}`,
	createdBy: r.createdBy,
	createdAt: r.createdAt,
	updatedAt: r.updatedAt,
	forkedFrom: null,
	archived: false,
});

const notFound = (rid: string) =>
	resourceNotFound("Stemma:RepoNotFound", { repositoryRid: rid });
const fallbacksOf = (rid: string) =>
	(settingsOf(rid).fallbackBranches ?? {}) as Record<
		string,
		{ names: string[] }
	>;
type CommitCheck = { name: string; [key: string]: unknown };
const checkResultsOf = (rid: string) => (settingsOf(rid).commitChecks ?? {}) as Record<string, CommitCheck[]>;
const requiredChecksOf = (rid: string) => (settingsOf(rid).requiredChecks ?? {}) as Record<string, string[]>;
const commitChecksOf = (rid: string, ref: string) => checkResultsOf(rid)[resolve(rid, ref) ?? ref] ?? [];
const empty = () => new Response(null, { status: 204 });

const svc: Service = {
	name: "stemma",
	prefix,
	handle: async ({ path, method, body, url }) => {
		const rest = path.slice(prefix.length);
		const split = (value: string) => {
			const at = value.indexOf(":");
			return { rid: value.slice(0, at), ref: value.slice(at + 1) };
		};
		const repos = () => resources.filter((x) => x.type === "code-repository");
		const guardRead = async (...rids: string[]) => {
			for (const rid of new Set(rids.filter(Boolean))) {
				const decision = await authorize(rid, READ);
				if (!decision.allowed) return deniedResponse(decision);
			}
			return undefined;
		};
		if (method === "GET" && rest.startsWith("/repos/commits/")) {
			const [unreachable = "", reachable = ""] = rest
				.slice("/repos/commits/".length)
				.split("..");
			const head = split(reachable);
			const excluded = unreachable ? split(unreachable) : undefined;
			const denied = await guardRead(head.rid, excluded?.rid);
			if (denied) return denied;
			const start = resolve(head.rid, head.ref);
			if (!start) return json({ values: [], nextPageToken: null });
			const filter = url.searchParams.get("path");
			const max = Number(url.searchParams.get("rangeMax")) || 1000;
			return json({
				values: log(
					head.rid,
					start,
					excluded ? resolve(excluded.rid, excluded.ref) : undefined,
				)
					.filter((commit) => {
						if (!filter) return true;
						const changes = diffFiles(
							filesAt(head.rid, commit.parents[0]),
							new Map(Object.entries(commit.files)),
						);
						return [
							...changes.addedFiles,
							...changes.modifiedFiles,
							...changes.deletedFiles,
						].some((changed) => changed.startsWith(filter));
					})
					.slice(0, max)
					.map(({ files, ...commit }) => commit),
				nextPageToken: null,
			});
		}
		if (method === "POST" && rest === "/repos/batch/headCommit") {
			const input = (await body()) as string[];
			if (!Array.isArray(input)) return invalidArgument("Stemma:InvalidArguments", { field: "repositories" });
			return json(Object.fromEntries(input.filter((repositoryRid) => byRid(repositoryRid)?.type === "code-repository").map((repositoryRid) => [repositoryRid, headOf(repositoryRid)])));
		}
		if (method === "POST" && rest === "/repos/commits/commit-hash-user-info") {
			const input = (await body()) as { commitHash?: string; repository?: string } | Array<{ commitHash?: string; repository?: string }>;
			const requests = Array.isArray(input) ? input : [input];
			const named = requests.map((request) => request?.repository).filter((rid): rid is string => typeof rid === "string");
			const denied = await guardRead(...named);
			if (denied) return denied;
			const searchable = named.length
				? repos().filter((repo) => named.includes(repo.rid))
				: (await Promise.all(repos().map(async (repo) => ((await authorize(repo.rid, READ)).allowed ? repo : undefined)))).filter((repo): repo is Resource => !!repo);
			const lookup = (request: { commitHash?: string; repository?: string }) => {
				const hash = request.commitHash ?? "";
				const repositories = request.repository ? [{ rid: request.repository }] : searchable;
				const commit = repositories.map((repo) => commitOf(repo.rid, hash)).find(Boolean);
				return commit ? { userId: me.id, name: commit.author.name, email: commit.author.email, timestamp: commit.author.date } : null;
			};
			if (!Array.isArray(input)) return json(lookup(input));
			return json(Object.fromEntries(input.map((request) => [request.commitHash ?? "", lookup(request)])));
		}
		if (method === "GET" && rest.startsWith("/repos/v2/diff/")) {
			const [from = "", to = ""] = rest
				.slice("/repos/v2/diff/".length)
				.split(/\.{2,3}/);
			const base = split(from);
			const head = split(to);
			const denied = await guardRead(base.rid, head.rid);
			if (denied) return denied;
			return json(
				diffFiles(filesAt(base.rid, base.ref), filesAt(head.rid, head.ref)),
			);
		}
		if (rest === "/repos") {
			if (method === "GET") return json(repos().map(repoOf));
			if (method !== "POST") return undefined;
			const req = (await body()) as {
				name?: string;
				path?: string;
				description?: string;
				parentRid?: string;
				parent?: string;
			};
			let parent = req?.parentRid ?? req?.parent ?? null;
			let name = req?.name;
			if (typeof req?.path === "string") {
				const parts = req.path.replace(/\/+$/, "").split("/");
				name = parts.pop();
				const requestedParent = parts
					.join("/")
					.replace(/^\/Foundry(?=\/|$)/, "");
				parent =
					resources.find((resource) => {
						if (!resource.type.startsWith("compass-")) return false;
						const names: string[] = [];
						let current: Resource | undefined = resource;
						while (current?.parent) {
							names.unshift(current.name);
							current = byRid(current.parent);
						}
						return `/${names.join("/")}` === requestedParent;
					})?.rid ?? null;
				if (!parent)
					return resourceNotFound("Compass:NotFound", {
						parentPath: requestedParent,
					});
			}
			if (!name?.trim())
				return invalidArgument("Stemma:InvalidArguments", { name });
			if (parent) {
				const decision = await authorize(parent, WRITE);
				if (!decision.allowed) return deniedResponse(decision);
			}
			if (
				resources.some(
					(resource) => resource.parent === parent && resource.name === name,
				)
			)
				return conflict("Compass:DuplicateName", { name });
			const stamp = now();
			const rid = `ri.stemma.main.repository.${crypto.randomUUID()}`;
			const created: Resource = {
				rid,
				name,
				type: "code-repository",
				parent,
				createdBy: me.id,
				createdAt: stamp,
				updatedAt: stamp,
				description: req?.description,
			};
			resources.push(created);
			return json(repoOf(created));
		}

		if (rest === "/repos/checks/batch" && method === "POST") {
			const input = (await body()) as Record<string, string[]>;
			const denied = await guardRead(...Object.keys(input));
			if (denied) return denied;
			return json(Object.fromEntries(Object.entries(input).map(([rid, refs]) => [rid, Object.fromEntries(refs.map((ref) => [ref, commitChecksOf(rid, ref)]))])));
		}

		const m = /^\/repos\/([^/]+)(\/.*)?$/.exec(rest);
		if (!m) return undefined;
		const rid = decodeURIComponent(m[1]);
		const sub = m[2] ?? "";
		const repo = repos().find((x) => x.rid === rid);

		if (!repo) return notFound(rid);
		const mutating = method === "PUT" || method === "DELETE" || (method === "POST" && (sub === "/refs" || sub.startsWith("/settings/") || /^\/commits\/.+\/checks$/.test(sub)));
		if (mutating) {
			const decision = await authorize(rid, WRITE);
			if (!decision.allowed) return deniedResponse(decision);
		}

		if (sub === "") {
			if (method === "GET") return json(repoOf(repo));
			if (method !== "DELETE") return undefined;
			resources.splice(resources.indexOf(repo), 1);
			await dropRepository(rid);
			await dropSecurityMode(rid);
			return empty();
		}

		if (sub === "/settings" || sub.startsWith("/settings/")) {
			const stored = Object.fromEntries(
				Object.entries(settingsOf(rid)).filter(
					([key]) => key !== "fallbackBranches",
				),
			);
			const current = {
				datasetDisplayMode: "PATH",
				isDatasetDisplayModeEditable: true,
				requireCommitMessage: false,
				upgradePrAutoMergeEnabled: false,
				deleteBranchWhenMergedByDefault: false,
				mergeWhenReadyByDefault: false,
				displayValidateMarketplaceBlockVersionButton: false,
				tagOnlyProtectedBranches: false,
				allowBetaOsdkTemplateGenerators: false,
				...stored,
			};
			if (sub === "/settings" && method === "GET") return json(current);
			if (method !== "POST") return undefined;
			const input = await body();
			const field = sub
				.slice("/settings/".length)
				.replace(/^set([A-Z])/, (_, letter: string) => letter.toLowerCase());
			if (
				!Object.hasOwn(current, field) ||
				field === "isDatasetDisplayModeEditable" ||
				(field === "datasetDisplayMode"
					? !["PATH", "RID"].includes(String(input))
					: typeof input !== "boolean")
			)
				return invalidArgument("Stemma:InvalidArguments", { field });
			await setSetting(rid, field, input);
			return empty();
		}
		if (sub === "/forks") return method === "GET" ? json([]) : undefined;
		if (sub === "/toggleableWebhooks")
			return method === "GET" ? json([]) : undefined;
		if (sub === "/head") {
			if (method === "PUT") {
				const input = (await body()) as { defaultBranch?: string };
				const target = input?.defaultBranch ?? "";
				if (!resolve(rid, target))
					return json(
						{
							errorCode: "NOT_FOUND",
							errorName: "Stemma:RefNotFound",
							parameters: { ref: target },
						},
						{ status: 404 },
					);
				await setDefaultBranch(rid, target);
				return empty();
			}
			if (method !== "GET") return undefined;
			const hash = headOf(rid);
			return json({
				commitish: `refs/heads/${defaultBranchOf(rid)}`,
				commitHash: hash,
				peeledCommitHash: hash === EMPTY_HASH ? undefined : hash,
			});
		}
		if (sub === "/refs") {
			if (method !== "POST") return undefined;
			const input = (await body()) as {
				refName?: string;
				commitHash?: string;
				message?: string;
			};
			const name = input?.refName ?? "";
			const target = resolve(rid, input?.commitHash);
			if (!name.trim() || !target || /\s|\.\.|~|\^|:/.test(name))
				return invalidArgument("Stemma:InvalidRef", { refName: name });

			if (name.startsWith("refs/heads/")) {
				const branchName = name.slice("refs/heads/".length);
				const violations = newViolations(rid, branchName, filesAt(rid, target));
				if (violations.length) {
					return invalidArgument("Stemma:InvalidState", {
						message: `This repository enforces project scope. Resources outside the project are not allowed: ${violations.join(", ")}`,
					});
				}
			}

			const created = name.startsWith("refs/tags/")
				? await createTag(rid, name, target, input.message)
				: await createBranch(rid, name, target);
			return json({ refCreated: created });
		}
		if (sub.startsWith("/refs/")) {
			if (method !== "DELETE") return undefined;
			const ref = decodeURIComponent(sub.slice("/refs/".length));
			const deleted = ref.startsWith("refs/tags/")
				? await deleteTag(rid, ref)
				: await deleteBranch(rid, ref);
			if (!deleted)
				return invalidArgument("Stemma:InvalidRef", { ref });
			return empty();
		}
		if (sub === "/branches" || sub === "/v2/branches") {
			const branches = branchList(rid).map((branch) => ({ name: `refs/heads/${branch.name}`, commitHash: branch.hash }));
			if (sub === "/branches") return json(branches);
			const start = Number(url.searchParams.get("pageStartToken")) || 0;
			const size = Number(url.searchParams.get("pageSize")) || branches.length;
			return json({ values: branches.slice(start, start + size), nextPageToken: start + size < branches.length ? String(start + size) : null });
		}
		if (sub === "/fallbacks") {
			if (method === "GET") return json(fallbacksOf(rid));
			if (method !== "PUT") return undefined;
			const input = (await body()) as Record<string, { names: string[] }>;
			if (!input || typeof input !== "object" || Array.isArray(input) || Object.values(input).some((entry) => !Array.isArray(entry?.names) || entry.names.some((name) => typeof name !== "string")))
				return invalidArgument("Stemma:InvalidArguments", { field: "fallbacks" });
			const next = { ...fallbacksOf(rid) };
			for (const [branch, entry] of Object.entries(input)) {
				if (entry.names.length) next[shortRef(branch)] = { names: entry.names };
				else delete next[shortRef(branch)];
			}
			await setSetting(rid, "fallbackBranches", next);
			return json(next);
		}
		const fallback = /^\/branches\/(.+)\/fallbacks$/.exec(sub);
		if (fallback) {
			const branch = shortRef(decodeURIComponent(fallback[1]));
			if (method === "GET")
				return json(fallbacksOf(rid)[branch] ?? { names: [] });
			if (method !== "PUT") return undefined;
			const input = (await body()) as { names?: string[] };
			if (!Array.isArray(input?.names) || input.names.some((name) => typeof name !== "string"))
				return invalidArgument("Stemma:InvalidArguments", { field: "names" });
			const names = input.names;
			const next = { ...fallbacksOf(rid) };
			if (names.length) next[branch] = { names };
			else delete next[branch];
			await setSetting(rid, "fallbackBranches", next);
			return json({ names });
		}
		if (sub === "/tags" || sub === "/v2/tags") {
			let tags = tagList(rid).map((tag) => ({ name: `refs/tags/${tag.name}`, commitHash: tag.hash }));
			if (sub === "/tags") return json(tags);
			const contains = url.searchParams.get("contains");
			if (contains) tags = tags.filter((tag) => tag.name.includes(contains));
			if (url.searchParams.get("reverse") === "true") tags.reverse();
			const start = Number(url.searchParams.get("pageStartToken")) || 0;
			const size = Number(url.searchParams.get("pageSize")) || tags.length;
			return json({ values: tags.slice(start, start + size), nextPageToken: start + size < tags.length ? String(start + size) : null });
		}
		if (sub === "/batch/resolve" || sub === "/resolve-commits") {
			const input = (await body()) as string[];
			if (!Array.isArray(input)) return invalidArgument("Stemma:InvalidArguments", { field: "commitishes" });
			return json(Object.fromEntries(input.map((ref) => [ref, resolve(rid, ref) ?? null])));
		}
		if (sub.startsWith("/resolve/")) {
			const commitish = decodeURIComponent(sub.slice("/resolve/".length));
			const hash = resolve(rid, commitish);
			if (!hash) return empty();
			return json({ commitish, peeledCommitHash: hash, commitHash: hash });
		}
		if (sub === "/branchStatus") {
			if (method !== "GET") return undefined;
			return json(Object.fromEntries(branchList(rid).flatMap(({ name, hash }) => {
				const commit = commitOf(rid, hash);
				if (!commit) return [];
				const { files: _files, ...head } = commit;
				return [[`refs/heads/${name}`, head]];
			})));
		}
		if (sub === "/checks") return json(Object.fromEntries(branchList(rid).map((branch) => [branch.name, commitChecksOf(rid, branch.hash)])));
		if (sub === "/checks/known" && method === "GET")
			return json([...new Set(Object.values(checkResultsOf(rid)).flat().map((check) => check.name))].sort());
		if (sub === "/checks/required" && method === "GET") return json(requiredChecksOf(rid));
		if (sub === "/batch/checks/required" && method === "POST") {
			const branches = (await body()) as string[];
			if (!Array.isArray(branches) || branches.some((branch) => typeof branch !== "string"))
				return invalidArgument("Stemma:InvalidArguments", { field: "branches" });
			return json(Object.fromEntries(branches.map((branch) => [branch, requiredChecksOf(rid)[shortRef(branch)] ?? []])));
		}
		const checkCommit = /^\/commits\/(.+)\/checks$/.exec(sub);
		if (checkCommit) {
			const hash = resolve(rid, decodeURIComponent(checkCommit[1]));
			if (!hash) return resourceNotFound("Stemma:RefNotFound", { commitish: checkCommit[1] });
			if (method === "GET") {
				const filter = url.searchParams.get("filter");
				return json(commitChecksOf(rid, hash).filter((check) => !filter || check.name === filter));
			}
			if (method !== "POST") return undefined;
			const input = (await body()) as CommitCheck;
			if (!input || typeof input.name !== "string" || !input.name.trim())
				return invalidArgument("Stemma:InvalidArguments", { field: "name" });
			const previous = checkResultsOf(rid);
			const checks = (previous[hash] ?? []).filter((check) => check.name !== input.name);
			const created = { ...input, commitHash: hash };
			checks.push(created);
			await setSetting(rid, "commitChecks", { ...previous, [hash]: checks });
			return json(created);
		}
		const required = /^\/branches\/(.+)\/checks\/required$/.exec(sub);
		if (required) {
			const branch = shortRef(decodeURIComponent(required[1]));
			const previous = requiredChecksOf(rid);
			if (method === "GET") return json(previous[branch] ?? []);
			if (method !== "PUT" && method !== "DELETE") return undefined;
			const names = (await body()) as string[];
			if (!Array.isArray(names) || names.some((name) => typeof name !== "string"))
				return invalidArgument("Stemma:InvalidArguments", { field: "names" });
			const current = previous[branch] ?? [];
			const next = method === "PUT" ? [...new Set([...current, ...names])] : current.filter((name) => !names.includes(name));
			await setSetting(rid, "requiredChecks", { ...previous, [branch]: next });
			return empty();
		}

		if (sub === "/paths/search") {
			const query = url.searchParams.get("q") ?? "";
			const prefix = url.searchParams.get("startPath") ?? "";
			const size = Number(url.searchParams.get("pageSize")) || 100;
			const paths = [...filesAt(rid, url.searchParams.get("commitish")).keys()].filter((path) => path.startsWith(prefix) && path.toLowerCase().includes(query.toLowerCase()));
			return json({ results: paths.slice(0, size), nextPageToken: paths.length > size ? String(size) : null });
		}
		if (sub === "/contents/search") {
			const query = url.searchParams.get("query") ?? "";
			const sensitive = url.searchParams.get("caseSensitive") === "true";
			const pathPrefix = url.searchParams.get("pathPrefix") ?? "";
			const extension = url.searchParams.get("fileExtension") ?? "";
			const results = [...filesAt(rid, url.searchParams.get("ref"))].filter(([path]) => path.startsWith(pathPrefix) && path.endsWith(extension)).flatMap(([filePath, contents]) => {
				const matches = contents.split("\n").flatMap((lineContent, index) => {
					const matchStart = sensitive ? lineContent.indexOf(query) : lineContent.toLowerCase().indexOf(query.toLowerCase());
					return matchStart < 0 || !query ? [] : [{ lineNumber: index + 1, lineContent, matchStart, matchEnd: matchStart + query.length }];
				});
				return matches.length ? [{ filePath, matches }] : [];
			});
			return json({ results });
		}
		if (sub.startsWith("/paths/tree/")) {
			const target = decodeURIComponent(
				sub.slice("/paths/tree/".length),
			).replace(/^\/+|\/+$/g, "");
			const files = filesAt(rid, url.searchParams.get("commitish"));
			const descendants = [...files].filter(
				([path]) => !target || path.startsWith(`${target}/`) || path === target,
			);
			const metadata: Record<string, unknown> = {};
			for (const [path, contents] of descendants) {
				if (path.endsWith("/")) continue;
				metadata[path] = {
					type: "FILE",
					path,
					binary: false,
					size: Buffer.byteLength(contents),
				};
			}
			return json({ metadata });
		}

		if (sub.startsWith("/paths/bulk-contents/")) {
			const target = decodeURIComponent(sub.slice("/paths/bulk-contents/".length)).replace(/^\/+|\/+$/g, "");
			const files = filesAt(rid, url.searchParams.get("commitish"));
			const pattern = url.searchParams.get("regex");
			const longest = Math.max(0, ...[...files.keys()].map((path) => path.length));
			const regex = pattern ? safeRegex(pattern, undefined, longest) : undefined;
			if (pattern && !regex) return invalidArgument("Stemma:InvalidArguments", { field: "regex" });
			const matches = [...files].filter(([path]) => (path === target || (path.startsWith(`${target}/`) && (url.searchParams.get("recursive") === "true" || !path.slice(target.length + 1).includes("/")))) && (!regex || regex.test(path)));
			const archive = new Bun.Archive(Object.fromEntries(matches), { compress: "gzip" });
			return new Response(await archive.bytes(), { headers: { "content-type": "application/octet-stream" } });
		}
		if (
			sub.startsWith("/paths/contents/") ||
			sub.startsWith("/paths/metadata/")
		) {
			const target = decodeURIComponent(
				sub.replace(/^\/paths\/(contents|metadata)\//, ""),
			).replace(/^\/+|\/+$/g, "");
			const files = filesAt(rid, url.searchParams.get("commitish"));
			if (sub.startsWith("/paths/metadata/")) {
				const response = codePathContents(files, target);
				if (response.status === 204) return response;
				return json((await response.json()).metadata);
			}
			return codePathContents(files, target);
		}

		if (sub.startsWith("/blame/")) {
			const target = decodeURIComponent(sub.slice("/blame/".length)).replace(
				/^\/+|\/+$/g,
				"",
			);
			const head = resolve(rid, url.searchParams.get("commitish"));
			const rows = head
				? blameRows(lookupFor(rid), head, target)
				: undefined;
			if (!rows) return empty();
			return json({ blameRows: rows });
		}
		void hasHistory;

		return undefined;
	},
};

export const stemmaGit: Service = {
	name: "stemma-git",
	prefix: "/stemma/git",
	handle: ({ req }) => handleGit(req, "/stemma/git"),
};

export default svc;
