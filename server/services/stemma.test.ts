import { describe, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";
import { resources } from "../lib/store";

describe("stemma", () => {
	test("endpoints on a created repo", async () => {
		await loadServices();
		const reqPost = new Request("http://localhost/stemma/api/repos", {
			method: "POST",
			body: JSON.stringify({ name: "test-repo", parentRid: "ri.compass.main.folder.1" }),
		});
		const resPost = await dispatch(reqPost, new URL(reqPost.url), new URL(reqPost.url).pathname);
		expect(resPost?.status).toBe(200);
		const body = await resPost?.json();
		const rid = body.rid;

		const reqForks = new Request(`http://localhost/stemma/api/repos/${rid}/forks`);
		const resForks = await dispatch(reqForks, new URL(reqForks.url), new URL(reqForks.url).pathname);
		expect(resForks?.status).toBe(200);
		expect(await resForks?.json()).toEqual([]);

		const reqBranchStatus = new Request(`http://localhost/stemma/api/repos/${rid}/branchStatus`);
		const resBranchStatus = await dispatch(reqBranchStatus, new URL(reqBranchStatus.url), new URL(reqBranchStatus.url).pathname);
		expect(resBranchStatus?.status).toBe(200);
		expect(await resBranchStatus?.json()).toEqual({});

		const reqChecks = new Request(`http://localhost/stemma/api/repos/${rid}/checks`);
		const resChecks = await dispatch(reqChecks, new URL(reqChecks.url), new URL(reqChecks.url).pathname);
		expect(resChecks?.status).toBe(200);
		expect(await resChecks?.json()).toEqual({});

		const reqBlame = new Request(`http://localhost/stemma/api/repos/${rid}/blame/some/path`);
		const resBlame = await dispatch(reqBlame, new URL(reqBlame.url), new URL(reqBlame.url).pathname);
		expect(resBlame?.status).toBe(204);
	});

	test("/stemma/git without a repository rid returns 404", async () => {
		await loadServices();
		const req = new Request("http://localhost/stemma/git/info/refs");
		const res = await dispatch(req, new URL(req.url), new URL(req.url).pathname);
		expect(res?.status).toBe(404);
	});
});
