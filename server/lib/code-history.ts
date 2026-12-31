import {
	type Commit,
	diffFiles,
	EMPTY_HASH,
	repoOf,
	resolve,
	type WorkState,
} from "./code-repo";

export type Lookup = (hash: string) => Commit | undefined;

export const lookupFor = (rid: string, state?: WorkState): Lookup => {
	const pending = new Map(
		(state?.pending ?? []).map((commit) => [commit.hash, commit]),
	);
	return (hash) => pending.get(hash) ?? repoOf(rid).commits.get(hash);
};

export const resolveIn = (
	rid: string,
	ref: string | undefined | null,
	state?: WorkState,
) => {
	const name = ref?.trim();
	if (state && name) {
		const pending = state.pending.find((commit) => commit.hash === name);
		if (pending) return pending.hash;
	}
	return resolve(rid, name);
};

const reachable = (lookup: Lookup, from: string | undefined) => {
	const seen = new Set<string>();
	const stack = from ? [from] : [];
	while (stack.length) {
		const hash = stack.pop() as string;
		if (seen.has(hash)) continue;
		seen.add(hash);
		for (const parent of lookup(hash)?.parents ?? []) stack.push(parent);
	}
	return seen;
};

const filesOfCommit = (commit: Commit | undefined) =>
	new Map(Object.entries(commit?.files ?? {}));

export const historyLog = (
	rid: string,
	lookup: Lookup,
	head: string,
	options: { exclude?: string; path?: string; max?: number } = {},
) => {
	const order = repoOf(rid).order;
	const excluded = reachable(lookup, options.exclude);
	const filter = options.path?.replace(/^\/+|\/+$/g, "");
	const rank = (hash: string) => {
		const at = order.indexOf(hash);
		return at === -1 ? Number.MAX_SAFE_INTEGER : at;
	};
	const touched = (commit: Commit) => {
		if (!filter) return true;
		const changes = diffFiles(
			filesOfCommit(lookup(commit.parents[0] ?? "")),
			filesOfCommit(commit),
		);
		return [
			...changes.addedFiles,
			...changes.modifiedFiles,
			...changes.deletedFiles,
		].some((path) => path === filter || path.startsWith(`${filter}/`));
	};
	return [...reachable(lookup, head)]
		.filter((hash) => !excluded.has(hash))
		.map(lookup)
		.filter((commit): commit is Commit => commit !== undefined)
		.sort(
			(a, b) =>
				b.committer.date.localeCompare(a.committer.date) ||
				rank(b.hash) - rank(a.hash),
		)
		.filter(touched)
		.slice(0, options.max ?? 1000)
		.map(({ files, ...commit }) => commit);
};

const linesOf = (contents: string | undefined) => {
	if (contents === undefined) return [];
	const lines = contents.split("\n");
	if (lines.at(-1) === "") lines.pop();
	return lines;
};

const matchLines = (before: string[], after: string[]) => {
	const map = new Map<number, number>();
	let start = 0;
	while (
		start < before.length &&
		start < after.length &&
		before[start] === after[start]
	) {
		map.set(start, start);
		start++;
	}
	let endBefore = before.length - 1;
	let endAfter = after.length - 1;
	while (
		endBefore >= start &&
		endAfter >= start &&
		before[endBefore] === after[endAfter]
	) {
		map.set(endAfter, endBefore);
		endBefore--;
		endAfter--;
	}
	const width = endBefore - start + 1;
	const height = endAfter - start + 1;
	if (width <= 0 || height <= 0 || width * height > 4_000_000) return map;
	const table = Array.from({ length: height + 1 }, () =>
		new Array<number>(width + 1).fill(0),
	);
	for (let row = height - 1; row >= 0; row--)
		for (let col = width - 1; col >= 0; col--)
			table[row][col] =
				after[start + row] === before[start + col]
					? table[row + 1][col + 1] + 1
					: Math.max(table[row + 1][col], table[row][col + 1]);
	let row = 0;
	let col = 0;
	while (row < height && col < width) {
		if (after[start + row] === before[start + col]) {
			map.set(start + row, start + col);
			row++;
			col++;
		} else if (table[row + 1][col] >= table[row][col + 1]) row++;
		else col++;
	}
	return map;
};

export const blameFile = (lookup: Lookup, head: string, path: string) => {
	const memo = new Map<string, (string | undefined)[]>();
	const blame = (hash: string): (string | undefined)[] => {
		const cached = memo.get(hash);
		if (cached) return cached;
		const commit = lookup(hash);
		const lines = linesOf(commit?.files[path]);
		const owners: (string | undefined)[] = lines.map(() => hash);
		memo.set(hash, owners);
		if (!commit) return owners;
		const unresolved = new Set(lines.map((_, index) => index));
		for (const parent of commit.parents) {
			const parentCommit = lookup(parent);
			if (parentCommit?.files[path] === undefined) continue;
			const matched = matchLines(linesOf(parentCommit.files[path]), lines);
			const inherited = blame(parent);
			for (const index of [...unresolved]) {
				const source = matched.get(index);
				if (source === undefined) continue;
				owners[index] = inherited[source];
				unresolved.delete(index);
			}
		}
		return owners;
	};
	const commit = lookup(head);
	if (!commit || commit.files[path] === undefined) return undefined;
	const lines = linesOf(commit.files[path]);
	const owners = blame(head);
	return lines.map((rawText, index) => ({
		rawText,
		commitHash: owners[index] ?? head,
	}));
};

export const dirtyCommit = (): Commit => {
	const author = {
		name: "ptdocker",
		email: "ptdocker@localhost",
		date: new Date().toISOString(),
	};
	return {
		hash: EMPTY_HASH,
		parents: [],
		message: "dirty working state",
		author,
		committer: author,
		files: {},
	};
};

export const blameRows = (
	lookup: Lookup,
	head: string,
	path: string,
	working?: string,
) => {
	const committed = blameFile(lookup, head, path);
	const rowOf = (hash: string) => {
		const { files, ...commit } = lookup(hash) ?? dirtyCommit();
		return commit;
	};
	if (working === undefined)
		return committed?.map((row) => ({
			commit: rowOf(row.commitHash),
			rawText: row.rawText,
		}));
	const current = linesOf(working);
	const before = linesOf(lookup(head)?.files[path]);
	const matched = matchLines(before, current);
	return current.map((rawText, index) => {
		const source = matched.get(index);
		const owner = source === undefined ? undefined : committed?.[source];
		return {
			commit: owner ? rowOf(owner.commitHash) : rowOf(EMPTY_HASH),
			rawText,
		};
	});
};
