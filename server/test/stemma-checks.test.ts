import { expect, test } from "bun:test";
import { pg } from "../db";
import { commitToBranch } from "../lib/code-repo";
import stemma from "../services/stemma";

const call = async (path: string, method = "GET", data?: unknown) => {
	const url = new URL(`http://localhost${stemma.prefix}${path}`);
	const req = new Request(url, { method, body: data === undefined ? undefined : JSON.stringify(data) });
	const response = await stemma.handle({ req, url, path: url.pathname, method, body: async () => data });
	if (!response) throw new Error(`Unhandled ${path}`);
	return response;
};

test("commit checks and required checks track repository commits and branches", async () => {
	const repo = await (await call("/repos", "POST", { name: `checks-${crypto.randomUUID()}` })).json();
	const rid = repo.rid as string;
	const base = `/repos/${rid}`;
	const commit = await commitToBranch(rid, "master", "create readme", new Map([["README.md", "hello"]]));
	expect((await call(`/repos/${rid}/branches/master/checks/required`, "PUT", ["lint", "test"])).status).toBe(204);
	expect(await (await call(`/repos/${rid}/branches/master/checks/required`)).json()).toEqual(["lint", "test"]);
	expect(await (await call(`/repos/${rid}/checks/required`)).json()).toEqual({ master: ["lint", "test"] });
	expect(await (await call(`/repos/${rid}/batch/checks/required`, "POST", ["master", "dev"])).json()).toEqual({ master: ["lint", "test"], dev: [] });
	expect((await call(`/repos/${rid}/branches/master/checks/required`, "DELETE", ["lint"])).status).toBe(204);
	expect(await (await call(`/repos/${rid}/branches/master/checks/required`)).json()).toEqual(["test"]);
	const result = { name: "test", status: "SUCCESS", description: "green" };
	expect(await (await call(`/repos/${rid}/commits/${commit.hash}/checks`, "POST", result)).json()).toMatchObject(result);
	expect(await (await call(`/repos/${rid}/commits/master/checks`)).json()).toMatchObject([{ ...result, commitHash: commit.hash }]);
	expect(await (await call(`/repos/${rid}/checks/known`)).json()).toEqual(["test"]);
	expect(await (await call(`/repos/${rid}/commits/master/checks?filter=lint`)).json()).toEqual([]);
	expect(await (await call(`/repos/${rid}/commits/master/checks?filter=test`)).json()).toMatchObject([{ name: "test" }]);
	expect(await (await call("/repos/checks/batch", "POST", { [rid]: ["master"] })).json()).toMatchObject({ [rid]: { master: [{ ...result, commitHash: commit.hash }] } });
	const rows = await pg`select settings from code_repo_meta where repo_rid = ${rid}`;
	expect(rows[0].settings.requiredChecks.master).toEqual(["test"]);
	expect(rows[0].settings.commitChecks[commit.hash][0]).toMatchObject(result);
	await call(base, "DELETE");
});
