import {
	branchList,
	createBranch,
	defaultBranchOf,
	dropRepository,
	filesAt,
	headOf,
	localHead,
	repoOf,
	resolve,
	workStateOf,
} from "../lib/code-repo";
import "../lib/code-seed";
import { kvGet, kvSet } from "../db";
import { extensionSupported, localExtensionRelease } from "../lib/local-extension";
import { depths, lineageEdges, resolveDataset } from "../lib/dataset-lineage";
import { scanUsages, projectOf } from "../lib/code-security";
import { gitTokenFor, retrieveStashed, stashToken } from "../lib/code-tokens";
import { currentUser } from "../lib/current-user";
import { invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { readabilityFor, requireWrite } from "../lib/access";
import { can } from "../lib/authz";
import { byRid, me, now, type Resource, resources } from "../lib/store";
import { json, type Service } from "../router";
import { listCodeTemplates } from "./repository-bootstrapper";
import { authoringBranch } from "./authoring-branch";
import { repositoryStatus } from "./repository-status";

const prefix = "/code/api";
const projectRid = "ri.compass.main.folder.proj-demo";

const languages = ["python", "java", "sql", "mesa"];
const defaultBranch = "master";
const extensionVersion = "0.24.0";
const defaultLmsToken = "fossantir-lms-token-local-dev";

const branchRepositories = new Map<string, Set<string>>();

const repoView = (r: Resource) => ({
	rid: r.rid,
	name: r.name,
	description: r.description ?? "",
	projectRid: r.parent,
	parentRid: r.parent,
	language: "python",
	defaultBranch: repoOf(r.rid).defaultBranch,
	createdBy: r.createdBy,
	createdAt: r.createdAt,
	updatedAt: r.updatedAt,
	permissions: ["view", "edit", "branch", "merge", "build"],
});

const repos = () => resources.filter((r) => r.type === "code-repository");

const defaultUserSettings = () => ({
	syntaxTheme: "LIGHT",
	showVerticalRuler: false,
	showLineBlame: false,
	shouldRenderWhitespace: false,
	vimMode: false,
	aipFeatures: {
		isAipAssistAvailable: false,
		isAipAutocompleteAvailable: false,
		isAutocompleteEnabledV2: false,
		maxCompletionLines: 10,
		showAipAssistButtonInCodeEditor: false,
		showAssistInlineButtonsInCodeEditorV2: false,
	},
});

const loadUserSettings = async () => {
	const stored = (await kvGet<Record<string, unknown>>("code-user-settings", currentUser().id)) ?? {};
	const defaults = defaultUserSettings();
	return {
		...defaults,
		...stored,
		aipFeatures: { ...defaults.aipFeatures, ...((stored.aipFeatures as Record<string, unknown>) ?? {}) },
	};
};

const datasetsInfoRoutes = new Set([
	"/datasets-info/directly-affected-datasets",
	"/datasets-info/immediate-downstream-datasets",
	"/datasets-info/affected-intermediate-datasets",
	"/datasets-info/repository-outputs",
]);

const svc: Service = {
	name: "authoring",
	prefix,
	handle: async ({ path, method, body, url, req }) => {
		const rest = path.slice(prefix.length);

		if (rest === "/status") return repositoryStatus({ path, method, body, url, req });

		if (rest === "/syncStatus" && method === "POST") {
			const input = (await body().catch(() => null)) as {
				repositoryRid?: string;
				branchWorkState?: {
					branchRef?: string;
					defaultRef?: string;
					workStateRid?: string;
				};
			} | null;
			const repoRid = input?.repositoryRid;
			const ws = input?.branchWorkState;
			if (repoRid && ws) {
				const branchHead = resolve(
					repoRid,
					ws.branchRef ?? defaultBranchOf(repoRid),
				);
				const defaultHead = resolve(
					repoRid,
					ws.defaultRef ?? defaultBranchOf(repoRid),
				);
				const state = ws.workStateRid
					? workStateOf(ws.workStateRid)
					: undefined;
				const local = state ? localHead(state) : branchHead;
				return json({
					defaultBranchStatus:
						branchHead && defaultHead && branchHead !== defaultHead
							? "OUT_OF_SYNC"
							: "IN_SYNC",
					remoteBranchStatus:
						state && branchHead && local !== branchHead
							? "OUT_OF_SYNC"
							: "IN_SYNC",
				});
			}
			return json({
				defaultBranchStatus: "IN_SYNC",
				remoteBranchStatus: "IN_SYNC",
			});
		}

		if (rest === "/settings") {
			const current = await loadUserSettings();
			if (method !== "PUT") return json(current);
			const incoming = ((await body()) ?? {}) as Record<string, unknown>;
			const updated = {
				...current,
				...incoming,
				aipFeatures: {
					...(current.aipFeatures as Record<string, unknown>),
					...((incoming.aipFeatures as Record<string, unknown>) ?? {}),
				},
			};
			await kvSet("code-user-settings", currentUser().id, updated);
			return json(updated);
		}

		if (rest.startsWith("/security/") && method === "POST") {
			const input = await body().catch(() => null);
			const repositoryRid = input?.repositoryRid ?? url.searchParams.get("repositoryRid");
			if (repositoryRid) {
				if (byRid(repositoryRid)?.type !== "code-repository") return resourceNotFound();
				if (!(await can(currentUser().id, repositoryRid, "compass:view"))) return permissionDenied();
			}
			if (rest === "/security/gitToken") {
				if (!repositoryRid) return invalidArgument();
				return json({ gitToken: await gitTokenFor(`repository:${repositoryRid}`) });
			}
			if (rest === "/security/superRepoToken") {
				if (input?.capabilities !== undefined && (!Array.isArray(input.capabilities) || !input.capabilities.every((item: unknown) => typeof item === "string"))) return invalidArgument();
				const capabilities = [...new Set<string>(input?.capabilities ?? [])].sort();
				return json({ gitToken: await gitTokenFor(`superrepo:${JSON.stringify(capabilities)}`) });
			}
			const secret = typeof input === "string" ? input : input?.secret;
			if (typeof secret !== "string" || !secret.trim()) return invalidArgument();
			if (rest === "/security/token/store/projects") {
				const projects = input.projectRids;
				if (!Array.isArray(projects) || !projects.length || !projects.every((rid: unknown) => typeof rid === "string")) return invalidArgument();
				const thirdPartyApplicationRids = input.thirdPartyApplicationRids ?? [];
				if (!Array.isArray(thirdPartyApplicationRids) || !thirdPartyApplicationRids.every((rid: unknown) => typeof rid === "string")) return invalidArgument();
				for (const rid of projects) {
					if (byRid(rid)?.type !== "compass-project") return resourceNotFound();
					if (!(await can(currentUser().id, rid, "compass:view"))) return permissionDenied();
				}
				const projectRids = [...new Set<string>(projects)].sort();
				await stashToken(secret, { userId: currentUser().id, projectRids, thirdPartyApplicationRids, token: await gitTokenFor(`projects:${JSON.stringify(projectRids)}`) });
				return json({});
			}
			if (rest === "/security/token/store") {
				await stashToken(secret, { userId: currentUser().id, repositoryRid: repositoryRid ?? undefined, capabilities: url.searchParams.getAll("capabilities"), token: await gitTokenFor(repositoryRid ? `repository:${repositoryRid}` : "cli") });
				return json({});
			}
			if (rest === "/security/token/retrieve") {
				const stored = await retrieveStashed(secret);
				if (!stored) return resourceNotFound();
				if (stored.repositoryRid && stored.repositoryRid !== repositoryRid) return permissionDenied();
				if (stored.projectRids && (!repositoryRid || !stored.projectRids.includes(projectOf(repositoryRid)?.rid ?? ""))) return permissionDenied();
				return json(stored.token);
			}
		}

		if (rest === "/lms-token" && method === "POST")
			return json(defaultLmsToken);

		if (method === "GET" && ["/extension", "/extension/latest-version", "/extension/version"].includes(rest)) {
			const track = rest === "/extension/latest-version" ? "stable" : url.searchParams.get("track") ?? "stable";
			const release = await localExtensionRelease(track);
			if (!release) return resourceNotFound(undefined, { track });
			if (rest !== "/extension") return json({ version: release.version, latestVersion: release.version });
			return new Response(Buffer.from(release.artifact, "base64"), {
				headers: {
					"content-type": "application/octet-stream",
					"content-disposition": `attachment; filename="code-repository-extension-${release.version}.vsix"`,
				},
			});
		}

		if (
			(rest === "/extension/is-supported" && method === "POST") ||
			(rest.startsWith("/extension/supported/") && method === "GET")
		) {
			const input = method === "POST" ? await body() : decodeURIComponent(rest.slice("/extension/supported/".length));
			const version = typeof input === "string" ? input : input?.version;
			const release = await localExtensionRelease(typeof input?.track === "string" ? input.track : undefined);
			const supported = !!release && typeof version === "string" && extensionSupported(version, release);
			return json({ isSupported: supported, supported });
		}

		if (rest === "/extension/install-bat" && method === "GET")
			return new Response(
				`@echo off\ncode --install-extension pltcorp.authoring-vscode@${extensionVersion}\n`,
				{ headers: { "content-type": "text/plain; charset=utf-8" } },
			);

		if (rest === "/extension/install-script" && method === "GET")
			return new Response(
				`#!/usr/bin/env sh\ncode --install-extension pltcorp.authoring-vscode@${extensionVersion}\n`,
				{ headers: { "content-type": "text/plain; charset=utf-8" } },
			);

		if (datasetsInfoRoutes.has(rest) && method === "POST") {
			const input = (await body()) as { repositoryRid?: string; datasetRids?: string[]; datasetRid?: string };
			const repository = input?.repositoryRid ? byRid(input.repositoryRid) : undefined;
			const outputs = repository?.type === "code-repository"
				? scanUsages(filesAt(repository.rid, "HEAD")).filter((usage) => usage.kind === "Output").map((usage) => resolveDataset(usage.target)).filter((rid): rid is string => !!rid)
				: [];
			const roots = input?.datasetRids ?? (input?.datasetRid ? [input.datasetRid] : outputs);
			const readable = await readabilityFor();
			if (rest === "/datasets-info/repository-outputs" || rest === "/datasets-info/directly-affected-datasets") return json({ datasets: outputs.filter(readable) });
			const edges = lineageEdges();
			const reached = depths(edges, roots, "down");
			const datasets = [...reached.entries()].filter(([rid, depth]) => depth > 0 && byRid(rid)?.type === "dataset" && (rest !== "/datasets-info/immediate-downstream-datasets" || depth === 1)).map(([rid]) => rid).filter(readable);
			return json({ datasets });
		}

		const repoBranchMatch = rest.match(
			/^\/branching\/([^/]+)(?:\/(create-branch|create-tag|add-to-branch))?$/,
		);
		if (
			repoBranchMatch &&
			(repoBranchMatch[2] ? method === "POST" : method === "DELETE")
		) {
			const repoRid = repoBranchMatch[1];
			const action = repoBranchMatch[2] ?? "";
			const input = ((await body().catch(() => null)) ?? {}) as {
				branchRid?: string;
				branchName?: string;
				name?: string;
				tagName?: string;
				sourceBranchName?: string;
				commitHash?: string;
				message?: string;
			};
			if (action === "create-branch" && method === "POST") {
				const name = input.branchName ?? input.name ?? "feature";
				const hash =
					input.commitHash ??
					resolve(
						repoRid,
						input.sourceBranchName ?? defaultBranchOf(repoRid),
					) ??
					headOf(repoRid) ??
					"";
				if (hash) await createBranch(repoRid, name, hash);
				return json({
					repositoryRid: repoRid,
					branchRid: input.branchRid ?? name,
					branchName: name,
					head: hash,
				});
			}
			if (action === "create-tag" && method === "POST") {
				const name = input.name ?? input.tagName ?? input.branchName ?? "v0.1.0";
				return authoringBranch(prefix)({
					path, method, body: async () => ({ ...input, name }), url, req,
				});
			}
			const adding = action === "add-to-branch" && method === "POST";
			if (adding || (action === "" && method === "DELETE")) {
				const branchRid =
					input.branchRid ?? url.searchParams.get("branchRid") ?? "default";
				if (
					typeof branchRid === "string" &&
					branchRid.trim() &&
					!branchRid.startsWith("ri.")
				) {
					if (!adding) {
						branchRepositories.get(branchRid)?.delete(repoRid);
						return json({});
					}
					const set = branchRepositories.get(branchRid) ?? new Set<string>();
					set.add(repoRid);
					branchRepositories.set(branchRid, set);
					return json({ repositoryRid: repoRid, branchRid });
				}
				return authoringBranch(prefix)({ path, method, body: async () => input, url, req });
			}
		}

		if (rest.startsWith("/branching/")) {
			const routed = await authoringBranch(prefix)({ path, method, body, url, req });
			if (routed) return routed;
		}

		if (rest === "/templates" || rest === "/repository-templates")
			return json(listCodeTemplates());
		if (rest === "/templates/batch") {
			const all = listCodeTemplates();
			const input = (await body().catch(() => null)) as
				| string[]
				| { templateIds?: string[]; ids?: string[]; rids?: string[] }
				| null;
			const requested = Array.isArray(input)
				? input
				: (input?.templateIds ?? input?.ids ?? input?.rids);
			const selected =
				requested && requested.length > 0
					? all.filter((t) => requested.includes(t.id))
					: all;
			return json(Object.fromEntries(selected.map((t) => [t.id, t])));
		}
		if (rest === "/languages") return json(languages);

		if (rest === "/workspace" || rest === "/workspace/metadata") {
			return json({
				defaultBranch,
				languages,
				templates: listCodeTemplates(),
				user: { id: me.id, username: me.username, displayName: me.displayName },
				features: { pullRequests: true, checks: true, preview: false },
				repositoryCount: repos().length,
			});
		}

		if (rest === "/repos" || rest === "/repositories") {
			if (method === "POST") {
				const input = (await body()) as {
					name?: string;
					description?: string;
					parentRid?: string;
					projectRid?: string;
				};
				if (!input?.name)
					return json(
						{
							errorCode: "INVALID_ARGUMENT",
							errorName: "Authoring:MissingName",
						},
						{ status: 400 },
					);
				const parent = input.parentRid ?? input.projectRid ?? projectRid;
				await requireWrite(parent);
				const stamp = now();
				const resource: Resource = {
					rid: `ri.stemma.main.repository.${crypto.randomUUID()}`,
					name: input.name,
					type: "code-repository",
					parent,
					createdBy: me.id,
					createdAt: stamp,
					updatedAt: stamp,
					description: input.description,
				};
				resources.push(resource);
				return json(repoView(resource));
			}
			return json(repos().map(repoView));
		}

		const match = rest.match(/^\/(?:repos|repositories)\/([^/]+)(?:\/(.*))?$/);
		if (!match) return undefined;
		const rid = match[1];
		const tail = match[2] ?? "";
		const repo = byRid(rid);
		if (repo?.type !== "code-repository") {
			return json(
				{
					errorCode: "NOT_FOUND",
					errorName: "Authoring:RepositoryNotFound",
					parameters: { repositoryRid: rid },
				},
				{ status: 404 },
			);
		}

		if (tail === "") {
			if (method === "DELETE") {
				resources.splice(resources.indexOf(repo), 1);
				await dropRepository(rid);
				return json({});
			}
			return json(repoView(repo));
		}

		if (tail === "branches")
			return json(
				branchList(rid).map((branch) => ({
					name: branch.name,
					head: branch.hash,
					createdAt: repo.createdAt,
				})),
			);
		if (tail === "metadata")
			return json({
				...repoView(repo),
				branches: branchList(rid).map((b) => b.name),
				languages,
			});
		if (tail === "files")
			return json(
				[...filesAt(rid, resolve(rid, "HEAD")).keys()].map((p) => ({
					path: p,
					type: "file",
				})),
			);

		if (tail.startsWith("contents/")) {
			const file = filesAt(rid, "HEAD").get(
				decodeURIComponent(tail.slice("contents/".length)),
			);
			if (file === undefined)
				return json(
					{ errorCode: "NOT_FOUND", errorName: "Authoring:FileNotFound" },
					{ status: 404 },
				);
			return new Response(file, {
				headers: { "content-type": "text/plain; charset=utf-8" },
			});
		}

		return undefined;
	},
};

export default svc;

export const repositoryLineage: Service = {
	name: "authoringRepositoryLineage",
	prefix: "/monocle/api/table/repo",
	handle: async ({ method, body }) => {
		if (method !== "POST") return undefined;
		const request = (await body()) ?? {};
		const repoRid = request.repoRid;
		if (typeof repoRid !== "string") return json({ rids: [] });
		const { resources } = await import("../lib/store");
		const { codeTransformTargets, repoSourcesFor } = await import("../lib/transform-runner");
		const datasets = await Promise.all(resources.filter((resource) => resource.type === "dataset").map(async (resource) => ({ resource, targets: await codeTransformTargets(resource.rid) })));
		const rids = datasets.filter(({ targets }) => repoSourcesFor(repoRid, request.branch ?? "master", targets).sources.length > 0).map(({ resource }) => resource.rid);
		return json({ rids });
	},
};
