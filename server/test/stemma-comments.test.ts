import { beforeAll, expect, test } from "bun:test";
import { migrate, pg } from "../db";
import svc from "../services/stemma-pull-request";
import { buildCommit, storeCommits } from "../lib/code-repo";

const base = "/stemma-pull-request/api";
const pull = `ri.stemma.main.pull-request.comments-${crypto.randomUUID()}`;
const call = async (method: string, path: string, payload: unknown = {}, status = 200) => {
	const url = new URL(`${base}${path}`, "http://localhost");
	const response = await svc.handle({ path: url.pathname, method, url, req: new Request(url, { method }), body: async () => payload });
	expect(response?.status).toBe(status);
	return response?.json();
};

beforeAll(async () => {
	await migrate();
	await pg`insert into stemma_pull_requests (rid, base_repository_rid, base_branch_name, head_repository_rid, head_commitish, title, description, status, created_by) values (${pull}, 'repo', 'main', 'repo', 'HEAD', 'comments test', '', 'OPEN', 'admin')`;
});

test("file and global pull request comments persist, filter, update, transform and delete", async () => {
	const before = buildCommit([], "before", new Map([["src/a.ts", "a\nb\nc\nreview"]]));
	const after = buildCommit([before.hash], "after", new Map([["src/a.ts", "new\na\nb\nc\nreview"]]));
	await storeCommits("repo", [before, after]);
	const file = await call("POST", `/pulls/${pull}/comments/file`, { content: { text: "review this" }, location: { path: "src/a.ts", line: 4 }, pullRequestVersionId: before.hash });
	expect(file.rid).toStartWith("ri.stemma.main.comment.");
	const other = await call("POST", `/pulls/${pull}/comments/file`, { content: { text: "elsewhere" }, location: { path: "src/b.ts", line: 8 } });
	const global = await call("POST", `/pulls/${pull}/comments/global`, { content: { text: "overall" } });
	expect((await call("GET", `/pulls/${pull}/comments/file?path=src%2Fa.ts`)).map((x: any) => x.rid)).toEqual([file.rid]);
	expect((await call("GET", `/pulls/${pull}/comments/file/transformed?path=src%2Fb.ts&pullRequestVersionId=HEAD`))[0].rid).toBe(other.rid);
	expect((await call("GET", `/pulls/${pull}/comments/global`))[0].content.text).toBe("overall");
	const transformed = await call("GET", `/pulls/${pull}/comments/file/transformed?path=src%2Fa.ts&pullRequestVersionId=${after.hash}`);
	expect(transformed[0].location.line).toBe(5);
	const removed = buildCommit([after.hash], "remove reviewed line", new Map([["src/a.ts", "new\na\nb\nc"]]));
	await storeCommits("repo", [removed]);
	const obsolete = await call("GET", `/pulls/${pull}/comments/file/transformed?path=src%2Fa.ts&pullRequestVersionId=${removed.hash}`);
	expect(obsolete[0].location).toBeNull();
	expect((await call("GET", `/pulls/${pull}/comments/file?path=src%2Fa.ts`))[0].location.line).toBe(4);
	const locations = await call("POST", `/pulls/${pull}/comments/transformedLocations`, { commentRids: [file.rid], pullRequestVersionId: after.hash });
	expect(locations.transformedLocations[file.rid].line).toBe(5);
	expect(locations.transformedLocations[other.rid]).toBeUndefined();
	const editedFile = await call("PUT", `/pulls/comments/file/${file.rid}`, { content: { text: "revised" }, location: { path: "src/a.ts", line: 5 } });
	expect(editedFile.location.line).toBe(5);
	const editedGlobal = await call("PUT", `/pulls/comments/global/${global.rid}`, { content: { text: "resolved" } });
	expect(editedGlobal.rid).toBe(global.rid);
	expect(editedGlobal.content.text).toBe("resolved");
	expect((await call("GET", `/pulls/${pull}/comments/file?path=src%2Fa.ts`))[0].content.text).toBe("revised");
	expect((await call("GET", `/pulls/${pull}/comments/global`))[0].content.text).toBe("resolved");
	await call("DELETE", `/pulls/comments/${file.rid}`);
	expect(await call("GET", `/pulls/${pull}/comments/file?path=src%2Fa.ts`)).toEqual([]);
	expect(await pg`select rid from stemma_pull_request_comments where rid = ${file.rid}`).toHaveLength(0);
	expect((await call("GET", `/pulls/${pull}/comments/global`))[0].rid).toBe(global.rid);
	const isolatedPull = `${pull}-isolated`;
	await pg`insert into stemma_pull_requests (rid, base_repository_rid, base_branch_name, head_repository_rid, head_commitish, title, description, status, created_by) values (${isolatedPull}, 'repo', 'main', 'repo', 'HEAD', 'isolated', '', 'OPEN', 'admin')`;
	expect(await call("GET", `/pulls/${isolatedPull}/comments/file`)).toEqual([]);
	expect(await call("GET", `/pulls/${isolatedPull}/comments/global`)).toEqual([]);
	expect(await call("POST", `/pulls/${isolatedPull}/comments/transformedLocations`, { commentRids: [other.rid] })).toEqual({ transformedLocations: {} });
	const stored = await pg`select content from stemma_pull_request_comments where rid = ${other.rid}`;
	expect(stored[0].content.text).toBe("elsewhere");
	await call("PUT", `/pulls/comments/global/${other.rid}`, { content: { text: "wrong kind" } }, 404);
	await call("DELETE", `/pulls/comments/${file.rid}`, {}, 404);
	for (const path of ["file", "file/transformed", "global"]) {
		const missing = await call("GET", `/pulls/missing/comments/${path}`, {}, 404);
		expect(missing.errorName).toBe("Stemma:RefNotFound");
	}
	await call("POST", "/pulls/missing/comments/transformedLocations", { commentRids: [other.rid] }, 404);
});
