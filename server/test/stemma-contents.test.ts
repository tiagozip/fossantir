import { expect, test } from "bun:test";
import { commitToBranch, createBranch, createTag } from "../lib/code-repo";
import stemma from "../services/stemma";

const call = async (path: string, method = "GET", data?: unknown) => {
	const url = new URL(`http://localhost${stemma.prefix}${path}`);
	const req = new Request(url, { method, body: data === undefined ? undefined : JSON.stringify(data) });
	const response = await stemma.handle({ req, url, path: url.pathname, method, body: async () => data });
	if (!response) throw new Error(`Unhandled ${path}`);
	return response;
};

test("repository contents resolve refs, list paged branches and tags, inspect paths and search code", async () => {
	const repo = await (await call("/repos", "POST", { name: `contents-${crypto.randomUUID()}` })).json();
	const rid = repo.rid as string;
	const base = `/repos/${rid}`;
	const first = await commitToBranch(rid, "master", "seed files", new Map([
		["src/app.py", "def compute():\n    return 42\n"],
		["src/nested/util.py", "VALUE = 'HelloWorld'\n"],
		["README.md", "# Demo Repo\n"],
	]));
	await createBranch(rid, "feature", first.hash);
	await createTag(rid, "v1.0", first.hash, "first tag");
	await createTag(rid, "v2.0", first.hash, "second tag");

	expect(await (await call("/repos/batch/headCommit", "POST", [rid])).json()).toEqual({ [rid]: first.hash });
	const users = await (await call("/repos/commits/commit-hash-user-info", "POST", { commitHash: first.hash, repository: rid })).json();
	expect(users).toMatchObject({ name: first.author.name, email: first.author.email, userId: expect.any(String) });

	expect(await (await call(`/repos/${rid}/resolve/master`)).json()).toMatchObject({ commitHash: first.hash, peeledCommitHash: first.hash });
	expect(await (await call(`/repos/${rid}/batch/resolve`, "POST", ["master", "refs/tags/v1.0", "missing"])).json()).toEqual({ master: first.hash, "refs/tags/v1.0": first.hash, missing: null });
	expect(await (await call(`/repos/${rid}/resolve-commits`, "POST", ["feature", "v2.0"])).json()).toEqual({ feature: first.hash, "v2.0": first.hash });

	const branches = await (await call(`/repos/${rid}/v2/branches?pageSize=1`)).json();
	expect(branches.values).toHaveLength(1);
	expect(branches.nextPageToken).toBe("1");
	const tags = await (await call(`/repos/${rid}/tags`)).json();
	expect(tags.map((tag: { name: string }) => tag.name)).toEqual(["refs/tags/v1.0", "refs/tags/v2.0"]);
	const tagsV2 = await (await call(`/repos/${rid}/v2/tags?contains=v2&reverse=true`)).json();
	expect(tagsV2.values).toEqual([{ name: "refs/tags/v2.0", commitHash: first.hash }]);

	expect(await (await call(`/repos/${rid}/paths/metadata/src/app.py?commitish=master`)).json()).toEqual({ type: "FILE", path: "src/app.py", binary: false, size: 29 });
	const second = await commitToBranch(rid, "master", "revise app", new Map([
		["src/app.py", "def compute():\n    return 43  # café\n"],
		["src/nested/util.py", "VALUE = 'HelloWorld'\n"],
		["README.md", "# Demo Repo\n"],
	]));
	expect(await (await call(`/repos/${rid}/paths/metadata/src/app.py?commitish=${first.hash}`)).json()).toMatchObject({ size: 29 });
	expect(await (await call(`/repos/${rid}/paths/metadata/src/app.py?commitish=master`)).json()).toMatchObject({ size: 38 });
	expect(await (await call(`/repos/${rid}/paths/metadata/src?commitish=master`)).json()).toEqual({ type: "DIRECTORY", path: "src", binary: false, size: 0 });
	expect((await call(`/repos/${rid}/paths/metadata/missing?commitish=master`)).status).toBe(204);
	const range = `${rid}:${first.hash}..${rid}:${second.hash}`;
	const history = await (await call(`/repos/commits/${range}?rangeMax=1&path=src/app.py`)).json();
	expect(history.values).toHaveLength(1);
	expect(history.values[0].hash).toBe(second.hash);
	const changes = await (await call(`/repos/v2/diff/${range}`)).json();
	expect(changes.modifiedFiles).toContain("src/app.py");
	const tree = await (await call(`/repos/${rid}/paths/tree/src?commitish=master`)).json();
	expect(Object.keys(tree.metadata).sort()).toEqual(["src/app.py", "src/nested/util.py"]);
	const bulk = await call(`/repos/${rid}/paths/bulk-contents/src?recursive=true&commitish=master`);
	expect(bulk.headers.get("content-type")).toBe("application/octet-stream");
	const files = await new Bun.Archive(await bulk.arrayBuffer()).files();
	expect(await files.get("src/app.py")?.text()).toContain("return 43");
	expect([...files.keys()].sort()).toEqual(["src/app.py", "src/nested/util.py"]);

	const pathSearch = await (await call(`/repos/${rid}/paths/search?q=util&startPath=src/&commitish=master`)).json();
	expect(pathSearch.results).toEqual(["src/nested/util.py"]);
	const contentSearch = await (await call(`/repos/${rid}/contents/search?query=helloworld&pathPrefix=src/&fileExtension=.py&ref=master`)).json();
	expect(contentSearch.results).toEqual([
		{ filePath: "src/nested/util.py", matches: [{ lineNumber: 1, lineContent: "VALUE = 'HelloWorld'", matchStart: 9, matchEnd: 19 }] },
	]);
	const sensitive = await (await call(`/repos/${rid}/contents/search?query=helloworld&caseSensitive=true&ref=master`)).json();
	expect(sensitive.results).toEqual([]);

	await call(base, "DELETE");
});
