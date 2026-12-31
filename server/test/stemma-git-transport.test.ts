import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { login, startServer } from "./auth-server";

const hasGit = Bun.which("git") !== null;
const rid = "ri.stemma.main.repository.demo-transforms";
const work = mkdtempSync(join(tmpdir(), "stemma-git-test-"));
let server: Awaited<ReturnType<typeof startServer>>;
let jwt = "";

const run = async (cwd: string, args: string[]) => {
	const proc = Bun.spawn(["git", ...args], {
		cwd,
		env: {
			PATH: process.env.PATH ?? "",
			HOME: work,
			GIT_CONFIG_NOSYSTEM: "1",
			GIT_TERMINAL_PROMPT: "0",
		},
		stdout: "pipe",
		stderr: "pipe",
	});
	const [out, err, code] = await Promise.all([
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
		proc.exited,
	]);
	return { out: out.trim(), err, code };
};

const auth = () => ["-c", `http.extraHeader=Authorization: Bearer ${jwt}`];

const identity = ["-c", "user.name=Pusher", "-c", "user.email=pusher@example.com"];

beforeAll(async () => {
	if (!hasGit) return;
	server = await startServer("fossantir_test_git_transport", {
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "git transport password",
	});
	jwt = (await login(server.origin, "admin", "git transport password")).jwt;
}, 180_000);

afterAll(async () => {
	if (hasGit) await server.stop();
	rmSync(work, { recursive: true, force: true });
}, 30000);

const api = async (path: string) =>
	fetch(`${server.origin}/stemma/api${path}`, {
		headers: { authorization: `Bearer ${jwt}` },
	}).then((r) => r.json());

const named = (branches: { name: string; commitHash: string }[], name: string) =>
	branches.find((b) => b.name === `refs/heads/${name}`);

test.skipIf(!hasGit)("clone, commit and push a new branch round trips into the repo api", async () => {
	const clone = join(work, "clone");
	const cloned = await run(work, [...auth(), "clone", `${server.origin}/stemma/git/${rid}.git`, clone]);
	expect(cloned.code).toBe(0);
	expect(readFileSync(join(clone, "build.gradle"), "utf8")).toContain("transforms.lang.python");

	const before = await api(`/repos/${rid}/branches`);
	const master = named(before, "master");
	expect(master?.commitHash).toBeTruthy();

	await run(clone, ["checkout", "-q", "-b", "feature/git-push"]);
	writeFileSync(join(clone, "notes.txt"), "pushed over smart http\n");
	await run(clone, ["add", "."]);
	const committed = await run(clone, [...identity, "commit", "-q", "-m", "add notes from git"]);
	expect(committed.code).toBe(0);
	const sha = (await run(clone, ["rev-parse", "HEAD"])).out;
	const pushed = await run(clone, [...auth(), "push", "origin", "feature/git-push"]);
	expect(pushed.code).toBe(0);

	const after = await api(`/repos/${rid}/branches`);
	expect(named(after, "feature/git-push")?.commitHash).toBe(sha);
	expect(named(after, "master")?.commitHash).toBe(master?.commitHash);
	const commits = await api(`/repos/commits/${master?.commitHash}..${rid}:refs/heads/feature/git-push`);
	expect(commits.values.map((c: { message: string }) => c.message)).toContain("add notes from git");
}, 30000);

test.skipIf(!hasGit)("a second clone sees the pushed branch with identical shas and file content", async () => {
	const second = join(work, "second");
	expect((await run(work, [...auth(), "clone", `${server.origin}/stemma/git/${rid}`, second])).code).toBe(0);
	expect((await run(second, ["branch", "-r"])).out).toContain("origin/feature/git-push");
	const first = await run(join(work, "clone"), ["rev-parse", "HEAD"]);
	expect((await run(second, ["rev-parse", "origin/feature/git-push"])).out).toBe(first.out);
	expect((await run(second, ["show", "origin/feature/git-push:notes.txt"])).out).toBe("pushed over smart http");
}, 30000);

test.skipIf(!hasGit)("fast-forward pushes to master and branch deletes are imported", async () => {
	const clone = join(work, "clone");
	await run(clone, ["checkout", "-q", "master"]);
	writeFileSync(join(clone, "second.txt"), "master moved\n");
	await run(clone, ["add", "."]);
	await run(clone, [...identity, "commit", "-q", "-m", "move master"]);
	const sha = (await run(clone, ["rev-parse", "HEAD"])).out;
	expect((await run(clone, [...auth(), "push", "origin", "master"])).code).toBe(0);
	expect((await run(clone, [...auth(), "push", "origin", ":feature/git-push"])).code).toBe(0);
	const branches = await api(`/repos/${rid}/branches`);
	expect(named(branches, "master")?.commitHash).toBe(sha);
	expect(named(branches, "feature/git-push")).toBeUndefined();
	expect((await api(`/repos/${rid}/head`)).commitHash).toBe(sha);
}, 30000);

test.skipIf(!hasGit)("unauthenticated requests get a basic challenge and unknown repos 404", async () => {
	const { handleGit } = await import("../lib/git-transport");
	const info = `http://localhost/stemma/git/${rid}.git/info/refs?service=git-upload-pack`;
	const denied = await handleGit(new Request(info), "/stemma/git");
	expect(denied.status).toBe(401);
	expect(denied.headers.get("www-authenticate")).toContain("Basic");
	const wrong = await handleGit(
		new Request(info, { headers: { authorization: `Basic ${btoa("x:nope.not.token")}` } }),
		"/stemma/git",
	);
	expect(wrong.status).toBe(401);
	const headers = { authorization: `Bearer ${jwt}` };
	const advert = await fetch(`${server.origin}/stemma/git/${rid}.git/info/refs?service=git-upload-pack`, { headers });
	expect(advert.status).toBe(200);
	expect(advert.headers.get("content-type")).toContain("git-upload-pack-advertisement");
	const missing = await fetch(
		`${server.origin}/stemma/git/ri.stemma.main.repository.nope/info/refs?service=git-upload-pack`,
		{ headers },
	);
	expect(missing.status).toBe(404);
}, 30000);

test.skipIf(!hasGit)("plain git clone with basic credentials in the url works through the server", async () => {
	const anonymous = await fetch(`${server.origin}/stemma/git/${rid}.git/info/refs?service=git-upload-pack`);
	expect(anonymous.status).toBe(401);
	expect(anonymous.headers.get("www-authenticate")).toContain("Basic");
	const target = new URL(`${server.origin}/stemma/git/${rid}.git`);
	target.username = "admin";
	target.password = jwt;
	const basic = join(work, "basic");
	const cloned = await run(work, ["clone", target.toString(), basic]);
	expect(cloned.code).toBe(0);
	expect(readFileSync(join(basic, "build.gradle"), "utf8")).toContain("transforms.lang.python");
	const wrong = new URL(target);
	wrong.password = "not-a-token";
	expect((await run(work, ["clone", wrong.toString(), join(work, "wrong")])).code).not.toBe(0);
}, 30000);
