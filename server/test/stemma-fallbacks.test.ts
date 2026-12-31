import { beforeAll, expect, test } from "bun:test";
import { pg } from "../db";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const call = async (path: string, method = "GET", data?: unknown, status = 200) => {
	const url = new URL(path, "http://localhost");
	const req = new Request(url, { method, body: data === undefined ? undefined : JSON.stringify(data) });
	const response = await dispatch(req, url, url.pathname);
	if (!response) throw new Error(`Unhandled ${path}`);
	expect(response.status).toBe(status);
	return response;
};

test("fallback branch updates merge and delete in the repository store", async () => {
	const repo = await (await call("/stemma/api/repos", "POST", { name: `fallbacks-${crypto.randomUUID()}` })).json();
	const batch = `/stemma/api/repos/${repo.rid}/fallbacks`;
	const dev = `/stemma/api/repos/${repo.rid}/branches/${encodeURIComponent("refs/heads/feature/dev")}/fallbacks`;
	const names = { names: ["master", "release"] };
	try {
		expect(await (await call(dev, "PUT", names)).json()).toEqual(names);
		expect(await (await call(dev)).json()).toEqual(names);
		expect(await (await call(batch)).json()).toEqual({ "feature/dev": names });
		const next = { release: { names: ["master"] } };
		expect(await (await call(batch, "PUT", { ...next, "feature/dev": { names: [] } })).json()).toEqual(next);
		expect(await (await call(dev)).json()).toEqual({ names: [] });
		await call(batch, "PUT", { release: { names: [1] } }, 400);
		expect(await (await call(batch)).json()).toEqual(next);
		const rows = await pg`select settings from code_repo_meta where repo_rid = ${repo.rid}`;
		expect(rows[0].settings.fallbackBranches).toEqual(next);
	} finally {
		await call(`/stemma/api/repos/${repo.rid}`, "DELETE", undefined, 204);
	}
});
