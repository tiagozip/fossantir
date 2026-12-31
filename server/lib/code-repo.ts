import { pg, transaction } from "../db";
import { me, now } from "./store";

export type Signature = { name: string; email: string; date: string };
export type Commit = {
	hash: string;
	parents: string[];
	message: string;
	author: Signature;
	committer: Signature;
	files: Record<string, string>;
};
export type Tag = {
	name: string;
	hash: string;
	message: string;
	tagger: Signature;
};
export type TemplateConfig = {
	parentTemplateId: string;
	childTemplates: { id: string }[];
};
export type FileChanges = {
	addedFiles: string[];
	modifiedFiles: string[];
	deletedFiles: string[];
	renamedFiles: Record<string, string>;
	copiedFiles: Record<string, string>;
};
export type WorkState = {
	rid: string;
	repositoryRid: string;
	branch: string;
	base: string | null;
	files: Map<string, string>;
	original: Map<string, string>;
	pending: Commit[];
	unique: boolean;
};
type Repo = {
	rid: string;
	defaultBranch: string;
	branches: Map<string, string>;
	tags: Map<string, Tag>;
	commits: Map<string, Commit>;
	order: string[];
	settings: Record<string, unknown>;
	templateConfig: TemplateConfig | null;
};

export const EMPTY_HASH = "f".repeat(40);

const repos = new Map<string, Repo>();
const workStates = new Map<string, WorkState>();

const toMap = (value: Record<string, string>) => new Map(Object.entries(value));
const toRecord = (value: Map<string, string>) =>
	Object.fromEntries([...value].sort(([a], [b]) => a.localeCompare(b)));

export const shortRef = (ref: string) =>
	ref.replace(/^refs\/(heads|tags)\//, "");

const blank = (rid: string): Repo => ({
	rid,
	defaultBranch: "master",
	branches: new Map(),
	tags: new Map(),
	commits: new Map(),
	order: [],
	settings: {},
	templateConfig: null,
});

export const repoOf = (rid: string) => {
	const existing = repos.get(rid);
	if (existing) return existing;
	const created = blank(rid);
	repos.set(rid, created);
	return created;
};

const hydrate = async () => {
	for (const row of await pg`select * from code_repo_meta`) {
		const repo = repoOf(row.repo_rid);
		repo.defaultBranch = row.default_branch;
		repo.settings = row.settings ?? {};
		repo.templateConfig = row.template_config ?? null;
	}
	for (const row of await pg`select * from code_commits order by seq`) {
		const repo = repoOf(row.repo_rid);
		repo.commits.set(row.hash, {
			hash: row.hash,
			parents: row.parents,
			message: row.message,
			author: row.author,
			committer: row.committer,
			files: row.files,
		});
		repo.order.push(row.hash);
	}
	for (const row of await pg`select * from code_refs`) {
		const repo = repoOf(row.repo_rid);
		if (row.kind === "branch") repo.branches.set(row.name, row.hash);
		else
			repo.tags.set(row.name, {
				name: row.name,
				hash: row.hash,
				message: row.message ?? "",
				tagger: row.tagger,
			});
	}
	for (const row of await pg`select * from code_work_states`)
		workStates.set(row.rid, {
			rid: row.rid,
			repositoryRid: row.repository_rid,
			branch: row.branch,
			base: row.base,
			files: toMap(row.files),
			original: toMap(row.original),
			pending: row.pending,
			unique: row.unique_state,
		});
};
await hydrate();

const saveMeta = (repo: Repo) =>
	pg`insert into code_repo_meta (repo_rid, default_branch, settings, template_config)
		values (${repo.rid}, ${repo.defaultBranch}, ${repo.settings}::jsonb, ${repo.templateConfig}::jsonb)
		on conflict (repo_rid) do update set default_branch = excluded.default_branch,
			settings = excluded.settings, template_config = excluded.template_config`;

const saveCommit = (repo: Repo, commit: Commit) =>
	pg`insert into code_commits (repo_rid, hash, parents, message, author, committer, files)
		values (${repo.rid}, ${commit.hash}, ${commit.parents}::jsonb, ${commit.message},
			${commit.author}::jsonb, ${commit.committer}::jsonb, ${commit.files}::jsonb)
		on conflict (repo_rid, hash) do nothing`;

const saveBranch = (repo: Repo, name: string) => {
	const hash = repo.branches.get(name);
	if (!hash)
		return pg`delete from code_refs where repo_rid = ${repo.rid} and kind = 'branch' and name = ${name}`;
	return pg`insert into code_refs (repo_rid, kind, name, hash) values (${repo.rid}, 'branch', ${name}, ${hash})
		on conflict (repo_rid, kind, name) do update set hash = excluded.hash`;
};

const saveWorkState = (state: WorkState) =>
	pg`insert into code_work_states (rid, repository_rid, branch, base, files, original, pending, unique_state)
		values (${state.rid}, ${state.repositoryRid}, ${state.branch}, ${state.base},
			${toRecord(state.files)}::jsonb, ${toRecord(state.original)}::jsonb,
			${state.pending}::jsonb, ${state.unique})
		on conflict (rid) do update set branch = excluded.branch, base = excluded.base,
			files = excluded.files, original = excluded.original, pending = excluded.pending`;

export const sign = (date = now()): Signature => ({
	name: me.displayName,
	email: me.email,
	date,
});

const hashOf = (
	parents: string[],
	author: Signature,
	message: string,
	files: Record<string, string>,
) =>
	new Bun.CryptoHasher("sha1")
		.update(JSON.stringify([parents, author, message, Object.entries(files)]))
		.digest("hex");

export const buildCommit = (
	parents: string[],
	message: string,
	files: Map<string, string>,
): Commit => {
	const author = sign();
	const record = toRecord(files);
	return {
		hash: hashOf(parents, author, message, record),
		parents,
		message,
		author,
		committer: author,
		files: record,
	};
};

export const storeCommits = async (rid: string, commits: Commit[]) => {
	const repo = repoOf(rid);
	for (const commit of commits) {
		if (repo.commits.has(commit.hash)) continue;
		repo.commits.set(commit.hash, commit);
		repo.order.push(commit.hash);
		await saveCommit(repo, commit);
	}
};

export const hasHistory = (rid: string) => repoOf(rid).commits.size > 0;

export const resolve = (rid: string, ref: string | undefined | null) => {
	const repo = repoOf(rid);
	const name = ref?.trim();
	if (!name || name === "HEAD") return repo.branches.get(repo.defaultBranch);
	if (repo.commits.has(name)) return name;
	const short = shortRef(name);
	if (name.startsWith("refs/tags/")) return repo.tags.get(short)?.hash;
	return (
		repo.branches.get(short) ??
		repo.tags.get(short)?.hash ??
		[...repo.commits.keys()].find((hash) => hash.startsWith(name))
	);
};

export const headOf = (rid: string, branch?: string) =>
	resolve(rid, branch) ?? EMPTY_HASH;

export const filesAt = (rid: string, ref?: string | null) => {
	const hash = resolve(rid, ref);
	const commit = hash ? repoOf(rid).commits.get(hash) : undefined;
	return commit ? toMap(commit.files) : new Map<string, string>();
};

export const filesOf = (rid: string) => filesAt(rid, "HEAD");

export const commitOf = (rid: string, hash: string | undefined | null) =>
	hash ? repoOf(rid).commits.get(hash) : undefined;

export const ancestors = (rid: string, from: string | undefined | null) => {
	const repo = repoOf(rid);
	const seen = new Set<string>();
	const stack = from ? [from] : [];
	while (stack.length) {
		const hash = stack.pop() as string;
		if (seen.has(hash)) continue;
		seen.add(hash);
		for (const parent of repo.commits.get(hash)?.parents ?? [])
			stack.push(parent);
	}
	return seen;
};

export const isAncestor = (
	rid: string,
	maybeAncestor: string | undefined | null,
	of: string | undefined | null,
) => !!maybeAncestor && ancestors(rid, of).has(maybeAncestor);

export const log = (rid: string, reachable: string, unreachable?: string) => {
	const repo = repoOf(rid);
	const excluded = unreachable ? ancestors(rid, unreachable) : new Set();
	return [...ancestors(rid, reachable)]
		.filter((hash) => !excluded.has(hash))
		.map((hash) => repo.commits.get(hash))
		.filter((commit): commit is Commit => commit !== undefined)
		.sort(
			(a, b) =>
				b.committer.date.localeCompare(a.committer.date) ||
				repo.order.indexOf(b.hash) - repo.order.indexOf(a.hash),
		);
};

export const mergeBase = (rid: string, a: string, b: string) => {
	const ofB = ancestors(rid, b);
	const queue = [a];
	const seen = new Set<string>();
	while (queue.length) {
		const hash = queue.shift() as string;
		if (seen.has(hash)) continue;
		seen.add(hash);
		if (ofB.has(hash)) return hash;
		queue.push(...(commitOf(rid, hash)?.parents ?? []));
	}
	return undefined;
};

export const diffFiles = (
	from: Map<string, string>,
	to: Map<string, string>,
): FileChanges => {
	const tracked = (map: Map<string, string>) =>
		[...map.keys()].filter((path) => !path.endsWith("/"));
	return {
		addedFiles: tracked(to)
			.filter((path) => !from.has(path))
			.sort(),
		modifiedFiles: tracked(to)
			.filter((path) => from.has(path) && from.get(path) !== to.get(path))
			.sort(),
		deletedFiles: tracked(from)
			.filter((path) => !to.has(path))
			.sort(),
		renamedFiles: {},
		copiedFiles: {},
	};
};

export const branchList = (rid: string) => {
	const repo = repoOf(rid);
	return [...repo.branches]
		.map(([name, hash]) => ({ name, hash }))
		.sort(
			(a, b) =>
				Number(b.name === repo.defaultBranch) -
					Number(a.name === repo.defaultBranch) || a.name.localeCompare(b.name),
		);
};

export const defaultBranchOf = (rid: string) => repoOf(rid).defaultBranch;

export const setDefaultBranch = async (rid: string, branch: string) => {
	const repo = repoOf(rid);
	repo.defaultBranch = shortRef(branch);
	await saveMeta(repo);
};

export const createBranch = async (rid: string, name: string, hash: string) => {
	const repo = repoOf(rid);
	const short = shortRef(name);
	if (repo.branches.has(short) || !repo.commits.has(hash)) return false;
	repo.branches.set(short, hash);
	await saveBranch(repo, short);
	return true;
};

export const deleteBranch = async (rid: string, name: string) => {
	const repo = repoOf(rid);
	const short = shortRef(name);
	if (short === repo.defaultBranch || !repo.branches.delete(short))
		return false;
	await saveBranch(repo, short);
	for (const state of workStates.values())
		if (state.repositoryRid === rid && state.branch === short)
			await removeWorkState(state.rid);
	return true;
};

export const createTag = async (
	rid: string,
	name: string,
	hash: string,
	message = "",
) => {
	const repo = repoOf(rid);
	const short = shortRef(name);
	if (repo.tags.has(short) || !repo.commits.has(hash)) return false;
	const tag = { name: short, hash, message, tagger: sign() };
	repo.tags.set(short, tag);
	await pg`insert into code_refs (repo_rid, kind, name, hash, message, tagger)
		values (${rid}, 'tag', ${short}, ${hash}, ${message}, ${tag.tagger}::jsonb)`;
	return true;
};

export const deleteTag = async (rid: string, name: string) => {
	const repo = repoOf(rid);
	const short = shortRef(name);
	if (!repo.tags.delete(short)) return false;
	await pg`delete from code_refs where repo_rid = ${rid} and kind = 'tag' and name = ${short}`;
	return true;
};

export const tagList = (rid: string) => [...repoOf(rid).tags.values()];

export const settingsOf = (rid: string) => repoOf(rid).settings;

export const setSetting = async (
	rid: string,
	field: string,
	value: unknown,
) => {
	const repo = repoOf(rid);
	repo.settings = { ...repo.settings, [field]: value };
	await saveMeta(repo);
};

export const templateConfigOf = (rid: string) => repoOf(rid).templateConfig;

export const setTemplateConfig = async (
	rid: string,
	config: TemplateConfig,
) => {
	const repo = repoOf(rid);
	repo.templateConfig = config;
	await saveMeta(repo);
};

export const commitToBranch = async (
	rid: string,
	branch: string,
	message: string,
	files: Map<string, string>,
) => {
	const repo = repoOf(rid);
	const short = shortRef(branch);
	const parent = repo.branches.get(short);
	const commit = buildCommit(parent ? [parent] : [], message, files);
	await storeCommits(rid, [commit]);
	repo.branches.set(short, commit.hash);
	await saveBranch(repo, short);
	return commit;
};

export const dropRepository = async (rid: string) => {
	repos.delete(rid);
	for (const [key, state] of workStates)
		if (state.repositoryRid === rid) workStates.delete(key);
	await transaction(async () => {
		await pg`delete from code_commits where repo_rid = ${rid}`;
		await pg`delete from code_refs where repo_rid = ${rid}`;
		await pg`delete from code_repo_meta where repo_rid = ${rid}`;
		await pg`delete from code_work_states where repository_rid = ${rid}`;
	});
};

export const workStateRid = (repositoryRid: string, branch: string) =>
	`ri.stemma.main.workstate.${Buffer.from(`${repositoryRid}:${branch}`).toString("base64url")}`;

export const workStateOf = (rid: string) => workStates.get(rid);

export const openWorkState = async (
	repositoryRid: string,
	branchName: string,
	options: { unique?: boolean; startingCommitish?: string } = {},
) => {
	const branch = shortRef(branchName);
	const rid = options.unique
		? `ri.stemma.main.workstate.${crypto.randomUUID()}`
		: workStateRid(repositoryRid, branch);
	const existing = workStates.get(rid);
	if (existing) return existing;
	const start =
		resolve(repositoryRid, branch) ??
		resolve(repositoryRid, options.startingCommitish) ??
		null;
	const files = filesAt(repositoryRid, start);
	const state: WorkState = {
		rid,
		repositoryRid,
		branch,
		base: start,
		files: new Map(files),
		original: new Map(files),
		pending: [],
		unique: options.unique === true,
	};
	workStates.set(rid, state);
	await saveWorkState(state);
	return state;
};

export const removeWorkState = async (rid: string) => {
	workStates.delete(rid);
	await pg`delete from code_work_states where rid = ${rid}`;
};

export const persistWorkState = (state: WorkState) => saveWorkState(state);

export const localHead = (state: WorkState) =>
	state.pending.at(-1)?.hash ?? state.base ?? EMPTY_HASH;

export const statusOf = (state: WorkState) => ({
	currentVersion: localHead(state),
	head: { commitish: `refs/heads/${state.branch}` },
	branch: `refs/heads/${state.branch}`,
	fileChanges: diffFiles(state.original, state.files),
});

export const commitWorkState = async (
	state: WorkState,
	message: string,
	patterns: string[],
) => {
	const selected = new Set(patterns);
	const all = selected.has("*");
	const snapshot = new Map(state.original);
	for (const path of new Set([
		...state.files.keys(),
		...state.original.keys(),
	])) {
		if (!all && !selected.has(path)) continue;
		const contents = state.files.get(path);
		if (contents === undefined) snapshot.delete(path);
		else snapshot.set(path, contents);
	}
	const parent = state.pending.at(-1)?.hash ?? state.base;
	const commit = buildCommit(parent ? [parent] : [], message, snapshot);
	state.pending.push(commit);
	state.original = snapshot;
	await saveWorkState(state);
	return commit;
};

export const pushWorkState = async (state: WorkState, force = false) => {
	const repo = repoOf(state.repositoryRid);
	if (!state.pending.length) {
		if (repo.branches.has(state.branch) || !state.base) return "UP_TO_DATE";
		repo.branches.set(state.branch, state.base);
		await saveBranch(repo, state.branch);
		return "OK";
	}
	const remote = repo.branches.get(state.branch);
	const head = localHead(state);
	const history = new Set(
		state.pending.flatMap((commit) =>
			commit.parents.flatMap((parent) => [
				...ancestors(state.repositoryRid, parent),
			]),
		),
	);
	if (!force && remote && !history.has(remote))
		return "REJECTED_NON_FAST_FORWARD";
	await storeCommits(state.repositoryRid, state.pending);
	repo.branches.set(state.branch, head);
	await saveBranch(repo, state.branch);
	state.base = head;
	state.pending = [];
	await saveWorkState(state);
	return "OK";
};

export const resetWorkState = async (state: WorkState, ref: string) => {
	const hash = resolve(state.repositoryRid, ref);
	if (!hash) return false;
	const files = filesAt(state.repositoryRid, hash);
	state.base = hash;
	state.pending = [];
	state.files = new Map(files);
	state.original = new Map(files);
	await saveWorkState(state);
	return true;
};

export const checkoutFiles = async (
	state: WorkState,
	ref: string,
	patterns: string[],
) => {
	const hash = resolve(state.repositoryRid, ref) ?? localHead(state);
	const source = state.pending.find((commit) => commit.hash === hash)
		? toMap(state.pending.find((commit) => commit.hash === hash)?.files ?? {})
		: filesAt(state.repositoryRid, hash);
	const matches = (path: string) =>
		patterns.some(
			(pattern) =>
				pattern === "*" ||
				pattern === path ||
				path.startsWith(`${pattern.replace(/\/+$/, "")}/`),
		);
	for (const path of new Set([...state.files.keys(), ...source.keys()])) {
		if (!matches(path)) continue;
		const contents = source.get(path);
		if (contents === undefined) state.files.delete(path);
		else state.files.set(path, contents);
	}
	await saveWorkState(state);
};

export type MergeOutcome = {
	mergeStatus: string;
	mergeSuccessful: boolean;
	mergeConflictFiles: { path: string; conflictType: string }[];
};

type Conflict = { path: string; conflictType: string };

export const threeWay = (
	baseFiles: Map<string, string>,
	mine: Map<string, string>,
	other: Map<string, string>,
) => {
	const merged = new Map(mine);
	const conflicts: Conflict[] = [];
	for (const path of new Set([
		...baseFiles.keys(),
		...mine.keys(),
		...other.keys(),
	])) {
		const base = baseFiles.get(path);
		const ours = mine.get(path);
		const theirs = other.get(path);
		if (ours === theirs || theirs === base) continue;
		if (ours === base) {
			if (theirs === undefined) merged.delete(path);
			else merged.set(path, theirs);
			continue;
		}
		conflicts.push({
			path,
			conflictType:
				ours === undefined
					? "DELETED_BY_US"
					: theirs === undefined
						? "DELETED_BY_THEM"
						: base === undefined
							? "BOTH_ADDED"
							: "BOTH_MODIFIED",
		});
	}
	return { merged, conflicts };
};

export const dirty = (state: WorkState) => {
	const changes = diffFiles(state.original, state.files);
	return (
		changes.addedFiles.length +
			changes.modifiedFiles.length +
			changes.deletedFiles.length >
		0
	);
};

export const mergeIntoWorkState = async (
	state: WorkState,
	ref: string,
): Promise<MergeOutcome> => {
	const rid = state.repositoryRid;
	const theirs = resolve(rid, ref);
	const outcome = (
		mergeStatus: string,
		mergeSuccessful: boolean,
		mergeConflictFiles: Conflict[] = [],
	) => ({ mergeStatus, mergeSuccessful, mergeConflictFiles });
	if (!theirs) return outcome("FAILED", false);
	const known = new Set([
		...state.pending.map((commit) => commit.hash),
		...state.pending.flatMap((commit) => [
			...ancestors(rid, commit.parents[0]),
		]),
		...ancestors(rid, state.base),
	]);
	if (known.has(theirs)) return outcome("ALREADY_UP_TO_DATE", true);
	if (dirty(state)) return outcome("CHECKOUT_CONFLICT", false);
	const theirFiles = filesAt(rid, theirs);
	if (
		!state.pending.length &&
		(!state.base || isAncestor(rid, state.base, theirs))
	) {
		state.base = theirs;
		state.files = new Map(theirFiles);
		state.original = new Map(theirFiles);
		await saveWorkState(state);
		return outcome("FAST_FORWARD", true);
	}
	const { merged, conflicts } = threeWay(
		filesAt(rid, state.base ? mergeBase(rid, state.base, theirs) : undefined),
		state.original,
		theirFiles,
	);
	if (conflicts.length) return outcome("CONFLICTING", false, conflicts);
	state.pending.push(
		buildCommit(
			[localHead(state), theirs],
			`Merge ${shortRef(ref)} into ${state.branch}`,
			merged,
		),
	);
	state.files = new Map(merged);
	state.original = new Map(merged);
	await saveWorkState(state);
	return outcome("MERGED", true);
};

export const mergeBranches = async (
	rid: string,
	baseBranch: string,
	headRef: string,
) => {
	const base = resolve(rid, baseBranch);
	const head = resolve(rid, headRef);
	if (!base || !head)
		return { ok: false as const, conflicts: [] as Conflict[] };
	if (ancestors(rid, base).has(head)) return { ok: true as const, hash: base };
	const repo = repoOf(rid);
	const short = shortRef(baseBranch);
	if (isAncestor(rid, base, head)) {
		repo.branches.set(short, head);
		await saveBranch(repo, short);
		return { ok: true as const, hash: head };
	}
	const ancestor = mergeBase(rid, base, head);
	const { merged, conflicts } = threeWay(
		filesAt(rid, ancestor),
		filesAt(rid, base),
		filesAt(rid, head),
	);
	if (conflicts.length) return { ok: false as const, conflicts };
	const commit = buildCommit(
		[base, head],
		`Merge ${shortRef(headRef)} into ${short}`,
		merged,
	);
	await storeCommits(rid, [commit]);
	repo.branches.set(short, commit.hash);
	await saveBranch(repo, short);
	return { ok: true as const, hash: commit.hash };
};

export type RevertOutcome =
	| { status: "REVERTED" | "ALREADY_REVERTED" }
	| { status: "FAILED" }
	| { status: "DIRTY" }
	| { status: "CONFLICTING"; conflicts: Conflict[] };

export const revertInWorkState = async (
	state: WorkState,
	ref: string,
): Promise<RevertOutcome> => {
	const rid = state.repositoryRid;
	const pending = state.pending.find((commit) => commit.hash === ref);
	const hash = pending?.hash ?? resolve(rid, ref);
	const target = pending ?? (hash ? commitOf(rid, hash) : undefined);
	if (!target) return { status: "FAILED" };
	if (dirty(state)) return { status: "DIRTY" };
	const parent = target.parents[0];
	const parentCommit =
		state.pending.find((commit) => commit.hash === parent) ??
		commitOf(rid, parent);
	const { merged, conflicts } = threeWay(
		toMap(target.files),
		state.original,
		toMap(parentCommit?.files ?? {}),
	);
	if (conflicts.length) return { status: "CONFLICTING", conflicts };
	const changes = diffFiles(state.original, merged);
	if (
		!changes.addedFiles.length &&
		!changes.modifiedFiles.length &&
		!changes.deletedFiles.length
	)
		return { status: "ALREADY_REVERTED" };
	state.pending.push(
		buildCommit(
			[localHead(state)],
			`Revert "${target.message.split("\n")[0]}"\n\nThis reverts commit ${target.hash}.`,
			merged,
		),
	);
	state.files = new Map(merged);
	state.original = new Map(merged);
	await saveWorkState(state);
	return { status: "REVERTED" };
};
