import { expect, test } from "bun:test";
import { commitToBranch } from "../lib/code-repo";
import { userContext } from "../lib/current-user";
import stemma from "../services/stemma";

const attacker = {
	id: "33333333-4444-5555-6666-777777777777",
	username: "attacker",
	displayName: "Attacker",
	email: "attacker@example.com",
	isAdmin: false,
};

const call = async (path: string, method = "GET", data?: unknown) => {
	const url = new URL(`http://localhost${stemma.prefix}${path}`);
	const req = new Request(url, { method, body: data === undefined ? undefined : JSON.stringify(data) });
	const response = await userContext.run(attacker, () =>
		stemma.handle({ req, url, path: url.pathname, method, body: async () => data }),
	);
	if (!response) throw new Error(`Unhandled ${path}`);
	return response;
};

test("bulk-contents refuses a catastrophic path regex instead of stalling the server", async () => {
	const repo = await (await call("/repos", "POST", { name: `dos-${crypto.randomUUID()}` })).json();
	const rid = repo.rid as string;
	const files = new Map<string, string>();
	for (let i = 0; i < 12; i++) files.set(`src/${"a".repeat(40)}z${i}`, "x");
	files.set("src/keep.py", "print(1)\n");
	await commitToBranch(rid, "master", "seed", files);
	const started = Date.now();
	const response = await call(
		`/repos/${rid}/paths/bulk-contents/src?recursive=true&commitish=master&regex=${encodeURIComponent("^src/(a+)+!$")}`,
	);
	expect(Date.now() - started).toBeLessThan(1000);
	expect(response.status).toBe(400);
});

test("bulk-contents still filters paths with an ordinary regex", async () => {
	const repo = await (await call("/repos", "POST", { name: `dos-ok-${crypto.randomUUID()}` })).json();
	const rid = repo.rid as string;
	await commitToBranch(rid, "master", "seed", new Map([["src/keep.py", "print(1)\n"], ["src/skip.txt", "no\n"]]));
	const response = await call(
		`/repos/${rid}/paths/bulk-contents/src?recursive=true&commitish=master&regex=${encodeURIComponent("\\.py$")}`,
	);
	expect(response.status).toBe(200);
	const archive = await new Bun.Archive(await response.arrayBuffer()).files();
	expect([...archive.keys()]).toEqual(["src/keep.py"]);
});
