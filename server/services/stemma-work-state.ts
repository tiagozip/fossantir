import {
	checkoutFiles,
	commitWorkState,
	diffFiles,
	filesAt,
	localHead,
	mergeIntoWorkState,
	openWorkState,
	persistWorkState,
	pushWorkState,
	removeWorkState,
	resetWorkState,
	revertInWorkState,
	statusOf,
	type WorkState,
	workStateOf,
} from "../lib/code-repo";
import { codePathContents } from "../lib/code-files";
import { newViolations } from "../lib/code-security";
import {
	blameRows,
	historyLog,
	lookupFor,
	resolveIn,
} from "../lib/code-history";
import { authorize, deniedResponse, READ, WRITE } from "../lib/access";
import { byRid } from "../lib/store";
import {
	conjureError,
	conjureErrorResponse,
	type ConjureErrorCode,
} from "../lib/conjure";
import { json, type Service } from "../router";

const prefix = "/stemma-work-state/api";

const fail = (
	_status: number,
	errorCode: ConjureErrorCode,
	errorName: string,
	parameters: Record<string, unknown> = {},
) => conjureErrorResponse(errorCode, errorName, parameters);

const invalidPath = (path: string) =>
	!path || path.split("/").some((part) => part === ".." || part === ".");

const clean = (path: string) => path.replace(/^\/+|\/+$/g, "");

const splitRef = (value: string) => {
	const at = value.indexOf(":");
	return { rid: value.slice(0, at), ref: value.slice(at + 1) };
};

const noContent = () => new Response(null, { status: 204 });

const guard = async (operation: string, ...rids: string[]) => {
	for (const rid of new Set(rids.filter(Boolean))) {
		const decision = await authorize(rid, operation);
		if (!decision.allowed) return deniedResponse(decision);
	}
	return undefined;
};

const guardRead = (...rids: string[]) => guard(READ, ...rids);

const moveOrCopy = (
	state: WorkState,
	source: string,
	destination: string,
	move: boolean,
) => {
	const entries = [...state.files].filter(
		([path]) => path === source || path.startsWith(`${source}/`),
	);
	if (!entries.length) return "missing";
	for (const [path, contents] of entries) {
		if (move) state.files.delete(path);
		state.files.set(`${destination}${path.slice(source.length)}`, contents);
	}
	return "ok";
};

export default {
	name: "stemmaWorkState",
	prefix,
	async handle(ctx) {
		const rest = ctx.path.slice(prefix.length);
		if (
			ctx.method === "GET" &&
			/^\/recent-users\/[^/]+\/get-and-record-view$/.test(rest)
		)
			return json({ recentUsers: {} });

		if (ctx.method === "GET" && rest.startsWith("/diff/")) {
			const [from = "", to = ""] = rest.slice("/diff/".length).split(/\.{2,3}/);
			const parse = (value: string) => {
				const at = value.indexOf(":");
				return { rid: value.slice(0, at), ref: value.slice(at + 1) };
			};
			const base = parse(from);
			const head = parse(to);
			const baseRepo = workStateOf(base.rid)?.repositoryRid ?? base.rid;
			const headRepo = workStateOf(head.rid)?.repositoryRid ?? head.rid;
			const denied = await guardRead(baseRepo, headRepo);
			if (denied) return denied;
			return json(
				diffFiles(filesAt(base.rid, base.ref), filesAt(head.rid, head.ref)),
			);
		}

		if (ctx.method === "GET" && rest.startsWith("/work-states/commits/")) {
			const range = rest.slice("/work-states/commits/".length);
			const split = range.indexOf("..");
			const unreachable = split === -1 ? "" : range.slice(0, split);
			const reachable = split === -1 ? range : range.slice(split + 2);
			const head = splitRef(reachable);
			const state = workStateOf(head.rid);
			const rid = state?.repositoryRid ?? head.rid;
			if (byRid(rid)?.type !== "code-repository")
				return fail(404, "NOT_FOUND", "Stemma:RepoNotFound");
			const excluded = unreachable ? splitRef(unreachable) : undefined;
			const denied = await guardRead(rid, excluded ? (workStateOf(excluded.rid)?.repositoryRid ?? excluded.rid) : "");
			if (denied) return denied;
			const start = resolveIn(rid, head.ref, state);
			if (!start) return json({ values: [], nextPageToken: null });
			const stop = excluded
				? resolveIn(
						workStateOf(excluded.rid)?.repositoryRid ?? excluded.rid,
						excluded.ref,
						workStateOf(excluded.rid),
					)
				: undefined;
			return json({
				values: historyLog(rid, lookupFor(rid, state), start, {
					exclude: stop,
					path: ctx.url.searchParams.get("path") ?? undefined,
					max: Number(ctx.url.searchParams.get("rangeMax")) || 1000,
				}),
				nextPageToken: null,
			});
		}

		const lookup = /^\/repos\/([^/]+)\/work-states\/(.+)$/.exec(rest);
		const create =
			ctx.method === "POST" && (rest === "/repos" || rest === "/work-states")
				? await ctx.body()
				: undefined;
		if ((lookup && ctx.method === "GET") || create) {
			const repositoryRid = lookup?.[1] ?? create.repositoryRid;
			if (byRid(repositoryRid)?.type !== "code-repository")
				return fail(404, "NOT_FOUND", "Stemma:RepoNotFound");
			const requested = lookup?.[2] ?? create.branchName ?? "master";
			const state = await openWorkState(
				repositoryRid,
				decodeURIComponent(requested),
				{
					unique: rest === "/work-states",
					startingCommitish: create?.branchStartingCommitish,
				},
			);
			return json({
				rid: state.rid,
				repositoryRid,
				branch: `refs/heads/${state.branch}`,
			});
		}

		const match = /^\/work-states\/([^/]+)(\/.*)?$/.exec(rest);
		if (!match)
			return ctx.method === "GET"
				? undefined
				: fail(
						500,
						"FAILED_PRECONDITION",
						"StemmaWorkState:InvalidWorkState",
						{ path: rest },
					);
		const state = workStateOf(decodeURIComponent(match[1]));
		if (!state)
			return fail(404, "NOT_FOUND", "StemmaWorkState:InvalidWorkState", {
				workStateRid: decodeURIComponent(match[1]),
			});
		const tail = match[2] ?? "";
		const refused = await guard(ctx.method === "GET" || tail === "/paths/contents" ? READ : WRITE, state.repositoryRid);
		if (refused) return refused;

		if (ctx.method === "DELETE" && tail === "") {
			await removeWorkState(state.rid);
			return noContent();
		}
		if (ctx.method === "GET" && tail.startsWith("/blame/")) {
			const path = clean(decodeURIComponent(tail.slice("/blame/".length)));
			const commitish = ctx.url.searchParams.get("commitish");
			const lookup = lookupFor(state.repositoryRid, state);
			const head = commitish
				? resolveIn(state.repositoryRid, commitish, state)
				: localHead(state);
			const rows = head
				? blameRows(
						lookup,
						head,
						path,
						commitish ? undefined : state.files.get(path),
					)
				: undefined;
			if (!rows) return fail(404, "NOT_FOUND", "Default:NotFound");
			return json({ blameRows: rows });
		}

		if (ctx.method === "POST" && tail === "/paths/contents") {
			const paths = await ctx.body();
			if (
				!Array.isArray(paths) ||
				paths.some((path) => typeof path !== "string")
			)
				return fail(400, "INVALID_ARGUMENT", "Stemma:InvalidArguments");
			const pathContents = [];
			for (const path of paths) {
				const response = codePathContents(state.files, clean(path));
				if (response.status === 204) continue;
				pathContents.push(await response.json());
			}
			return json({ pathContents });
		}
		if (ctx.method === "GET" && tail.startsWith("/paths/contents/"))
			return codePathContents(
				state.files,
				clean(tail.slice("/paths/contents/".length)),
			);
		if (ctx.method === "POST" && tail.startsWith("/paths/files/")) {
			const target = tail.slice("/paths/files/".length).replace(/^\/+/, "");
			if (invalidPath(target) || target.endsWith("/"))
				return fail(400, "INVALID_ARGUMENT", "Stemma:InvalidArguments");
			state.files.set(target, await ctx.req.text());
			await persistWorkState(state);
			return noContent();
		}
		if (ctx.method === "POST" && tail === "/paths/bulkFiles") {
			const input = await ctx.body();
			if (
				!Array.isArray(input?.files) ||
				input.files.some(
					(file: { path?: string; base64Contents?: string }) =>
						typeof file.path !== "string" ||
						invalidPath(file.path.replace(/^\/+/, "")) ||
						typeof file.base64Contents !== "string",
				)
			)
				return fail(400, "INVALID_ARGUMENT", "Stemma:InvalidArguments");
			for (const file of input.files)
				state.files.set(
					file.path.replace(/^\/+/, ""),
					Buffer.from(file.base64Contents, "base64").toString("utf8"),
				);
			await persistWorkState(state);
			return noContent();
		}
		if (ctx.method === "POST" && tail.startsWith("/paths/dirs/")) {
			const target = clean(tail.slice("/paths/dirs/".length));
			if (invalidPath(target))
				return fail(400, "INVALID_ARGUMENT", "Stemma:InvalidArguments");
			const exists = [...state.files.keys()].some(
				(path) => path === target || path.startsWith(`${target}/`),
			);
			if (exists) return fail(409, "CONFLICT", "Default:Conflict");
			state.files.set(`${target}/`, "");
			await persistWorkState(state);
			return noContent();
		}
		if (ctx.method === "DELETE" && tail.startsWith("/paths/contents/")) {
			const target = clean(tail.slice("/paths/contents/".length));
			for (const path of [...state.files.keys()])
				if (path === target || path.startsWith(`${target}/`))
					state.files.delete(path);
			await persistWorkState(state);
			return noContent();
		}
		if (
			ctx.method === "POST" &&
			(tail === "/paths/rename" || tail === "/paths/copy")
		) {
			const input = await ctx.body();
			const source = clean(String(input?.sourcePath ?? ""));
			const destination = clean(String(input?.destinationPath ?? ""));
			if (invalidPath(source) || invalidPath(destination))
				return fail(400, "INVALID_ARGUMENT", "Stemma:InvalidArguments");
			if (destination === source || destination.startsWith(`${source}/`))
				return fail(400, "INVALID_ARGUMENT", "Stemma:InvalidArguments");
			const occupied = [...state.files.keys()].some(
				(path) => path === destination || path.startsWith(`${destination}/`),
			);
			if (occupied && input?.force !== true)
				return fail(409, "CONFLICT", "Default:Conflict");
			if (occupied)
				for (const path of [...state.files.keys()])
					if (path === destination || path.startsWith(`${destination}/`))
						state.files.delete(path);
			const result = moveOrCopy(
				state,
				source,
				destination,
				tail === "/paths/rename",
			);
			if (result === "missing")
				return fail(404, "NOT_FOUND", "Default:NotFound");
			await persistWorkState(state);
			return noContent();
		}

		if (ctx.method === "GET" && tail === "/status")
			return json(statusOf(state));

		const expected = ctx.req.headers.get("If-Match");
		if (
			ctx.method === "POST" &&
			expected &&
			expected.replaceAll('"', "") !== localHead(state)
		)
			return json(
				conjureError(
					"FAILED_PRECONDITION",
					"StemmaWorkState:VersionNotMatched",
					{ expected },
				),
				{ status: 412 },
			);

		if (ctx.method === "POST" && tail === "/commit") {
			const input = await ctx.body();
			if (
				typeof input?.commitMessage !== "string" ||
				!Array.isArray(input.filePatterns) ||
				input.filePatterns.some((path: unknown) => typeof path !== "string")
			)
				return fail(400, "INVALID_ARGUMENT", "Stemma:InvalidArguments");
			await commitWorkState(state, input.commitMessage, input.filePatterns);
			return json({ gitStatus: statusOf(state) });
		}
		if (ctx.method === "POST" && tail === "/push") {
			const input = await ctx.body();
			const head = state.pending.at(-1);
			const violations = head
				? newViolations(
						state.repositoryRid,
						state.branch,
						new Map(Object.entries(head.files)),
					)
				: [];
			if (violations.length)
				return json({
					result: "REJECTED_OTHER_REASON",
					message: `This repository enforces project scope. Resources outside the project are not allowed: ${violations.join(", ")}`,
					gitStatus: statusOf(state),
				});
			const result = await pushWorkState(state, input?.force === true);
			return json({
				result,
				message:
					result === "REJECTED_NON_FAST_FORWARD"
						? "The remote branch has commits that are not in your branch"
						: undefined,
				gitStatus: statusOf(state),
			});
		}
		if (ctx.method === "POST" && tail === "/merge") {
			const input = await ctx.body();
			const outcome = await mergeIntoWorkState(
				state,
				String(input?.commitish ?? ""),
			);
			return json({ ...outcome, gitStatus: statusOf(state) });
		}
		if (ctx.method === "POST" && tail === "/revert") {
			const input = await ctx.body();
			if (typeof input?.commitish !== "string" || !input.commitish)
				return fail(400, "INVALID_ARGUMENT", "Stemma:InvalidCommitish");
			const outcome = await revertInWorkState(state, input.commitish);
			if (outcome.status === "FAILED")
				return fail(404, "NOT_FOUND", "Stemma:RefNotFound");
			if (outcome.status === "DIRTY")
				return fail(409, "CONFLICT", "StemmaWorkState:InvalidWorkState");
			if (outcome.status === "CONFLICTING")
				return json({
					revertStatus: "CONFLICTING",
					revertSuccessful: false,
					revertConflictFiles: outcome.conflicts,
					gitStatus: statusOf(state),
				});
			return json({
				revertStatus: outcome.status,
				revertSuccessful: true,
				revertConflictFiles: [],
				gitStatus: statusOf(state),
			});
		}
		if (ctx.method === "POST" && tail === "/reset") {
			const input = await ctx.body();
			if (!(await resetWorkState(state, String(input?.commitish ?? ""))))
				return fail(404, "NOT_FOUND", "Stemma:RefNotFound");
			return json({ gitStatus: statusOf(state) });
		}
		if (ctx.method === "POST" && tail === "/checkout/files") {
			const input = await ctx.body();
			if (!Array.isArray(input?.filePatterns))
				return fail(400, "INVALID_ARGUMENT", "Stemma:InvalidArguments");
			await checkoutFiles(
				state,
				String(input.commitish ?? ""),
				input.filePatterns.map((path: string) => clean(path)),
			);
			return json({ gitStatus: statusOf(state) });
		}

		return fail(
			500,
			"FAILED_PRECONDITION",
			"StemmaWorkState:InvalidWorkState",
			{ path: rest },
		);
	},
} satisfies Service;
