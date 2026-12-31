import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { authorize, deniedResponse, READ, WRITE } from "./access";
import { authenticate } from "./auth";
import {
	type Commit,
	createBranch,
	createTag,
	defaultBranchOf,
	deleteBranch,
	deleteTag,
	repoOf,
	setDefaultBranch,
	storeCommits,
} from "./code-repo";
import type { CurrentUser } from "./current-user";
import { byRid } from "./store";

export type PushEvent = {
	rid: string;
	user: CurrentUser;
	updates: { ref: string; before: string | null; after: string | null }[];
};

export const pushListeners: ((event: PushEvent) => void | Promise<void>)[] = [];

type Cache = {
	dir: string;
	signature: string;
	shaToHash: Map<string, string>;
};

const root = mkdtempSync(join(tmpdir(), "fossantir-git-"));
process.on("exit", () => rmSync(root, { recursive: true, force: true }));

const caches = new Map<string, Cache>();
const locks = new Map<string, Promise<unknown>>();

const locked = <T>(rid: string, work: () => Promise<T>) => {
	const run = (locks.get(rid) ?? Promise.resolve()).then(work, work);
	locks.set(
		rid,
		run.catch(() => undefined),
	);
	return run;
};

const dirNameOf = (rid: string) =>
	`${new Bun.CryptoHasher("sha1").update(rid).digest("hex")}.git`;

const gitEnv = (extra: Record<string, string> = {}) => ({
	PATH: process.env.PATH ?? "/usr/bin:/bin",
	HOME: root,
	GIT_CONFIG_NOSYSTEM: "1",
	GIT_CONFIG_GLOBAL: "/dev/null",
	GIT_TERMINAL_PROMPT: "0",
	...extra,
});

const git = async (
	cwd: string,
	args: string[],
	input?: Uint8Array | string,
) => {
	const proc = Bun.spawn(["git", ...args], {
		cwd,
		env: gitEnv(),
		stdin: input === undefined ? "ignore" : new Blob([input]),
		stdout: "pipe",
		stderr: "pipe",
	});
	const [stdout, stderr, code] = await Promise.all([
		new Response(proc.stdout).arrayBuffer(),
		new Response(proc.stderr).text(),
		proc.exited,
	]);
	if (code !== 0) throw new Error(`git ${args[0]} failed: ${stderr.trim()}`);
	return Buffer.from(stdout);
};

const validRef = (name: string) =>
	name.length > 0 &&
	![...name].some((char) => char <= " " || char === "\u007f") &&
	!/[~^:?*[\\]/.test(name) &&
	!name.includes("..") &&
	!name.includes("@{") &&
	!name.includes("//") &&
	!/^[-/]|[/.]$|\.lock$|\/\.|^@$/.test(name);

const quotePath = (path: string) =>
	/^"|[\n\\]/.test(path)
		? `"${path.replace(/[\\"]/g, "\\$&").replace(/\n/g, "\\n")}"`
		: path;

const stamp = (date: string) => {
	const parsed = new Date(date);
	const seconds = Number.isNaN(parsed.getTime())
		? 0
		: Math.floor(parsed.getTime() / 1000);
	const offset = /([+-])(\d{2}):?(\d{2})$/.exec(date);
	return `${seconds} ${offset ? `${offset[1]}${offset[2]}${offset[3]}` : "+0000"}`;
};

const person = (who: Commit["author"]) =>
	`${who.name.replace(/[<>\n]/g, "")} <${who.email.replace(/[<>\n]/g, "")}> ${stamp(who.date)}`;

const signatureOf = (rid: string) => {
	const repo = repoOf(rid);
	return JSON.stringify([
		repo.defaultBranch,
		repo.commits.size,
		[...repo.branches],
		[...repo.tags].map(([name, tag]) => [name, tag.hash]),
	]);
};

const orderOf = (rid: string) => {
	const { commits } = repoOf(rid);
	const seen = new Set<string>();
	const out: Commit[] = [];
	const stack: [Commit, boolean][] = [];
	for (const start of commits.values()) {
		stack.push([start, false]);
		while (stack.length) {
			const [commit, expanded] = stack.pop() as [Commit, boolean];
			if (expanded) {
				out.push(commit);
				continue;
			}
			if (seen.has(commit.hash)) continue;
			seen.add(commit.hash);
			stack.push([commit, true]);
			for (const parent of commit.parents) {
				const found = commits.get(parent);
				if (found && !seen.has(parent)) stack.push([found, false]);
			}
		}
	}
	return out;
};

const encoder = new TextEncoder();

const materialise = async (rid: string) => {
	const signature = signatureOf(rid);
	const cached = caches.get(rid);
	if (cached?.signature === signature) return cached;
	const dir = join(root, dirNameOf(rid));
	rmSync(dir, { recursive: true, force: true });
	mkdirSync(dir, { recursive: true });
	await git(dir, ["init", "--bare", "-q", "."]);
	await git(dir, ["config", "http.receivepack", "true"]);
	await git(dir, ["config", "receive.denyDeletes", "false"]);
	await git(dir, ["config", "receive.denyNonFastForwards", "false"]);
	const repo = repoOf(rid);
	const marks = new Map<string, number>();
	const chunks: Uint8Array[] = [];
	const text = (value: string) => chunks.push(encoder.encode(value));
	const data = (bytes: Uint8Array) => {
		text(`data ${bytes.length}\n`);
		chunks.push(bytes);
		text("\n");
	};
	for (const commit of orderOf(rid)) {
		const mark = marks.size + 1;
		marks.set(commit.hash, mark);
		text(`commit refs/stemma/${mark}\nmark :${mark}\n`);
		text(`author ${person(commit.author)}\ncommitter ${person(commit.committer)}\n`);
		data(encoder.encode(`${commit.message}\n`));
		const parents = commit.parents
			.map((parent) => marks.get(parent))
			.filter((parent): parent is number => parent !== undefined);
		if (parents[0] !== undefined) text(`from :${parents[0]}\n`);
		for (const parent of parents.slice(1)) text(`merge :${parent}\n`);
		text("deleteall\n");
		for (const [path, content] of Object.entries(commit.files)) {
			text(`M 100644 inline ${quotePath(path)}\n`);
			data(encoder.encode(content));
		}
		text("\n");
	}
	for (const [name, hash] of repo.branches) {
		const mark = marks.get(hash);
		if (mark === undefined || !validRef(name)) continue;
		text(`reset refs/heads/${name}\nfrom :${mark}\n\n`);
	}
	for (const [name, tag] of repo.tags) {
		const mark = marks.get(tag.hash);
		if (mark === undefined || !validRef(name)) continue;
		text(`reset refs/tags/${name}\nfrom :${mark}\n\n`);
	}
	const marksFile = join(dir, "marks");
	await git(
		dir,
		["fast-import", "--quiet", `--export-marks=${marksFile}`],
		Buffer.concat(chunks),
	);
	const shaByMark = new Map<number, string>();
	for (const line of (await Bun.file(marksFile).text()).split("\n")) {
		const [mark, sha] = line.split(" ");
		if (mark && sha) shaByMark.set(Number(mark.slice(1)), sha);
	}
	const shaToHash = new Map<string, string>();
	for (const [hash, mark] of marks) {
		const sha = shaByMark.get(mark);
		if (sha) shaToHash.set(sha, hash);
	}
	const scratch = await git(dir, [
		"for-each-ref",
		"--format=delete %(refname)",
		"refs/stemma",
	]);
	if (scratch.length) await git(dir, ["update-ref", "--stdin"], scratch);
	const defaultBranch = defaultBranchOf(rid);
	await git(dir, ["symbolic-ref", "HEAD", `refs/heads/${validRef(defaultBranch) ? defaultBranch : "master"}`]);
	const entry = { dir, signature, shaToHash };
	caches.set(rid, entry);
	return entry;
};

const refsOf = async (dir: string) => {
	const out = (
		await git(dir, ["for-each-ref", "--format=%(objectname) %(refname)"])
	).toString();
	return new Map(
		out
			.split("\n")
			.filter(Boolean)
			.map((line) => {
				const [sha = "", ref = ""] = line.split(" ");
				return [ref, sha] as const;
			}),
	);
};

const importNew = async (
	rid: string,
	dir: string,
	shaToHash: Map<string, string>,
	tips: string[],
) => {
	if (!tips.length) return;
	const known = [...shaToHash.keys()];
	const order = (
		await git(
			dir,
			["rev-list", "--topo-order", "--reverse", "--stdin"],
			`${tips.join("\n")}\n${known.map((sha) => `^${sha}`).join("\n")}\n`,
		)
	)
		.toString()
		.split("\n")
		.filter(Boolean);
	if (!order.length) return;
	const format = "%H%x00%P%x00%an%x00%ae%x00%aI%x00%cn%x00%ce%x00%cI%x00%B%x01";
	const meta = (
		await git(dir, [
			"log",
			"--no-walk=unsorted",
			"--stdin",
			`--format=${format}`,
		], `${order.join("\n")}\n`)
	)
		.toString()
		.split("\x01")
		.map((block) => block.replace(/^\n/, ""))
		.filter(Boolean);
	const byCommit = new Map(meta.map((block) => [block.slice(0, 40), block]));
	const commits: Commit[] = [];
	for (const sha of order) {
		const block = byCommit.get(sha);
		if (!block) continue;
		const [, parents = "", an = "", ae = "", ad = "", cn = "", ce = "", cd = "", ...message] =
			block.split("\x00");
		const tree = (
			await git(dir, ["ls-tree", "-r", "-z", "--full-tree", sha])
		)
			.toString()
			.split("\0")
			.filter(Boolean);
		const entries = tree.flatMap((line) => {
			const tab = line.indexOf("\t");
			const [, type = "", blob = ""] = line.slice(0, tab).split(" ");
			return type === "blob" ? [{ blob, path: line.slice(tab + 1) }] : [];
		});
		const files: Record<string, string> = {};
		if (entries.length) {
			const raw = await git(
				dir,
				["cat-file", "--batch"],
				`${entries.map((entry) => entry.blob).join("\n")}\n`,
			);
			let at = 0;
			for (const entry of entries) {
				const eol = raw.indexOf(10, at);
				const size = Number(raw.subarray(at, eol).toString().split(" ")[2]);
				files[entry.path] = raw.subarray(eol + 1, eol + 1 + size).toString("utf8");
				at = eol + 1 + size + 1;
			}
		}
		const hash = sha;
		shaToHash.set(sha, hash);
		commits.push({
			hash,
			parents: parents
				.split(" ")
				.filter(Boolean)
				.map((parent) => shaToHash.get(parent) ?? parent),
			message: message.join("\x00").replace(/\n+$/, ""),
			author: { name: an, email: ae, date: ad },
			committer: { name: cn, email: ce, date: cd },
			files,
		});
	}
	await storeCommits(rid, commits);
};

const moveBranch = async (rid: string, name: string, hash: string) => {
	const repo = repoOf(rid);
	if (repo.branches.get(name) === hash) return;
	if (!repo.branches.has(name)) {
		await createBranch(rid, name, hash);
		return;
	}
	if (name === repo.defaultBranch) {
		const holder = "stemma-git-holder";
		await createBranch(rid, holder, hash);
		await setDefaultBranch(rid, holder);
		await deleteBranch(rid, name);
		await createBranch(rid, name, hash);
		await setDefaultBranch(rid, name);
		await deleteBranch(rid, holder);
		return;
	}
	await deleteBranch(rid, name);
	await createBranch(rid, name, hash);
};

const applyRefs = async (
	rid: string,
	before: Map<string, string>,
	after: Map<string, string>,
	shaToHash: Map<string, string>,
) => {
	const updates: PushEvent["updates"] = [];
	for (const [ref, sha] of after) {
		if (before.get(ref) === sha) continue;
		const hash = shaToHash.get(sha);
		if (!hash) continue;
		const name = ref.replace(/^refs\/(heads|tags)\//, "");
		if (ref.startsWith("refs/heads/")) await moveBranch(rid, name, hash);
		else if (ref.startsWith("refs/tags/")) {
			await deleteTag(rid, name);
			await createTag(rid, name, hash);
		} else continue;
		updates.push({
			ref,
			before: before.get(ref) ? (shaToHash.get(before.get(ref) ?? "") ?? null) : null,
			after: hash,
		});
	}
	for (const [ref, sha] of before) {
		if (after.has(ref)) continue;
		const name = ref.replace(/^refs\/(heads|tags)\//, "");
		if (ref.startsWith("refs/heads/")) await deleteBranch(rid, name);
		else if (ref.startsWith("refs/tags/")) await deleteTag(rid, name);
		else continue;
		updates.push({ ref, before: shaToHash.get(sha) ?? null, after: null });
	}
	return updates;
};

const refusal = (reason: string, status: number) =>
	new Response(`${reason}\n`, {
		status,
		headers: { "content-type": "text/plain; charset=utf-8" },
	});

const challenge = () =>
	new Response("authentication required\n", {
		status: 401,
		headers: {
			"www-authenticate": 'Basic realm="fossantir git", charset="UTF-8"',
			"content-type": "text/plain; charset=utf-8",
		},
	});

export const gitUser = async (req: Request) => {
	const header = req.headers.get("authorization") ?? "";
	const basic = /^Basic\s+(.+)$/i.exec(header)?.[1];
	if (!basic && !/^Bearer\s+\S+/i.test(header)) return undefined;
	const token = basic
		? (() => {
				const decoded = Buffer.from(basic, "base64").toString("utf8");
				const colon = decoded.indexOf(":");
				const password = decoded.slice(colon + 1);
				return password || decoded.slice(0, colon);
			})()
		: undefined;
	const forwarded = token
		? new Request(req.url, { headers: { authorization: `Bearer ${token}` } })
		: req;
	const auth = await authenticate(forwarded);
	return auth.kind === "session" || auth.kind === "token" ? auth.user : undefined;
};

const parseCgi = (raw: Buffer) => {
	const split = raw.indexOf("\r\n\r\n");
	const alt = raw.indexOf("\n\n");
	const [end, gap] = split >= 0 && (alt < 0 || split < alt) ? [split, 4] : [alt, 2];
	if (end < 0) return new Response(raw, { status: 502 });
	const headers = new Headers();
	let status = 200;
	for (const line of raw.subarray(0, end).toString().split(/\r?\n/)) {
		const colon = line.indexOf(":");
		if (colon < 0) continue;
		const key = line.slice(0, colon).trim();
		const value = line.slice(colon + 1).trim();
		if (key.toLowerCase() === "status") status = Number.parseInt(value, 10) || 200;
		else headers.append(key, value);
	}
	return new Response(raw.subarray(end + gap), { status, headers });
};

export const handleGit = async (req: Request, prefix: string) => {
	const url = new URL(req.url);
	const rest = decodeURIComponent(url.pathname).slice(prefix.length);
	const match = /^\/([^/]+?)(?:\.git)?(\/(?:info\/refs|git-upload-pack|git-receive-pack))$/.exec(rest);
	if (!match) return new Response("not found\n", { status: 404 });
	const rid = match[1] ?? "";
	const sub = match[2] ?? "";
	const user = await gitUser(req);
	if (!user) return challenge();
	const resource = byRid(rid);
	if (resource?.type !== "code-repository")
		return new Response("repository not found\n", { status: 404 });
	const service = url.searchParams.get("service");
	const isInfo = sub === "/info/refs";
	const wantsPush = isInfo ? service === "git-receive-pack" : sub === "/git-receive-pack";
	const read = await authorize(rid, READ, user);
	const decision = read.allowed && wantsPush ? await authorize(rid, WRITE, user) : read;
	if (!decision.allowed) {
		const denied = deniedResponse(decision);
		if (req.headers.get("accept")?.includes("application/json")) return denied;
		return denied.status === 404
			? new Response("repository not found\n", { status: 404 })
			: refusal(
					`${user.username} may not ${decision.operation === WRITE ? "write" : "read"} this repository`,
					denied.status,
				);
	}
	if (isInfo && req.method !== "GET") return new Response("method not allowed\n", { status: 405 });
	if (!isInfo && req.method !== "POST") return new Response("method not allowed\n", { status: 405 });
	if (isInfo && service !== "git-upload-pack" && service !== "git-receive-pack")
		return new Response("dumb git transport is not supported\n", { status: 403 });
	const body = isInfo ? new Uint8Array() : new Uint8Array(await req.arrayBuffer());
	return locked(rid, async () => {
		const cache = await materialise(rid);
		const before = wantsPush && !isInfo ? await refsOf(cache.dir) : undefined;
		const env = gitEnv({
			GIT_PROJECT_ROOT: root,
			GIT_HTTP_EXPORT_ALL: "1",
			PATH_INFO: `/${dirNameOf(rid)}${sub}`,
			REQUEST_METHOD: req.method,
			QUERY_STRING: url.search.slice(1),
			CONTENT_TYPE: req.headers.get("content-type") ?? "",
			CONTENT_LENGTH: String(body.length),
			HTTP_CONTENT_ENCODING: req.headers.get("content-encoding") ?? "",
			HTTP_GIT_PROTOCOL: req.headers.get("git-protocol") ?? "",
			REMOTE_USER: user.username,
			REMOTE_ADDR: "127.0.0.1",
			GIT_COMMITTER_NAME: user.displayName,
			GIT_COMMITTER_EMAIL: user.email,
		});
		const proc = Bun.spawn(["git", "http-backend"], {
			env,
			stdin: body.length ? new Blob([body]) : "ignore",
			stdout: "pipe",
			stderr: "pipe",
		});
		const [out, , code] = await Promise.all([
			new Response(proc.stdout).arrayBuffer(),
			new Response(proc.stderr).text(),
			proc.exited,
		]);
		const response = parseCgi(Buffer.from(out));
		if (code !== 0 && response.status === 200)
			return new Response("git backend failed\n", { status: 500 });
		if (before && response.status === 200) {
			const after = await refsOf(cache.dir);
			const tips = [...new Set([...after.values()])].filter((sha) => !cache.shaToHash.has(sha));
			try {
				await importNew(rid, cache.dir, cache.shaToHash, tips);
				const updates = await applyRefs(rid, before, after, cache.shaToHash);
				caches.delete(rid);
				for (const listener of pushListeners) await listener({ rid, user, updates });
			} catch (error) {
				caches.delete(rid);
				console.error(`[git] import failed for ${rid}`, error);
			}
		}
		return response;
	});
};
