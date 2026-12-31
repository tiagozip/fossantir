import { expect, test } from "bun:test";
import service from "../services/repository-status";

const call = async (payload: unknown) => {
	const url = new URL("http://localhost/ai-fde/api/status");
	const method = "POST";
	const response = await service.handle({ req: new Request(url, { method }), path: url.pathname, url, method, body: async () => payload });
	if (!response) throw new Error("Unhandled repository status");
	return { status: response.status, body: await response.json() };
};

test("repository status resolves actual refs rather than reporting ready for every branch", async () => {
	const repositoryRid = "ri.stemma.main.repository.demo-transforms";
	expect(await call({ repositoryRid })).toEqual({ status: 200, body: { status: "READY", defaultBranchStatus: "IN_SYNC", remoteBranchStatus: "IN_SYNC" } });
	const missing = await call({ repositoryRid, branchWorkState: { branchRef: "refs/heads/missing" } });
	expect(missing.status).toBe(200);
	expect(missing.body.status).toBe("BRANCH_NOT_FOUND");
	expect(missing.body.defaultBranchStatus).toBe("OUT_OF_SYNC");
	expect((await call({ repositoryRid: "missing" })).status).toBe(404);
});
