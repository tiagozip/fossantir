import { beforeAll, expect, test } from "bun:test";
import { kvGet, kvSet, pg } from "../db";
import { currentUser } from "../lib/current-user";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const call = async (method: string, path: string, payload?: unknown) => {
	const url = new URL(path, "http://localhost");
	const req = new Request(url, { method, body: payload === undefined ? undefined : JSON.stringify(payload) });
	const response = await dispatch(req, url, url.pathname);
	if (!response) throw new Error(`No handler for ${path}`);
	return { status: response.status, body: response.status === 204 ? undefined : await response.json() };
};

test("unmarking decisions are scoped to a marked repository and merged branch", async () => {
	const repositoryRid = `ri.stemma.main.repository.${crypto.randomUUID()}`;
	const pullRequestRid = `ri.stemma.main.pull-request.${crypto.randomUUID()}`;
	const [first, second] = [crypto.randomUUID(), crypto.randomUUID()];
	const markingState = await kvGet<{ markings?: unknown[] }>("multipass-markings", "state");
	await kvSet("multipass-markings", "state", { ...markingState, markings: [...(markingState?.markings ?? []), ...[first, second].map((id) => ({ id, categoryId: "fixture", access: [currentUser().id] }))] });
	resources.push({ rid: repositoryRid, name: "Unmarking fixture", type: "code-repository", parent: null, createdBy: currentUser().id, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), markings: [first, second] });
	try {
		await pg`insert into stemma_pull_requests (rid, base_repository_rid, base_branch_name, head_repository_rid, head_commitish, title, description, status, created_by) values (${pullRequestRid}, ${repositoryRid}, 'master', ${repositoryRid}, 'feature', '', '', 'OPEN', 'fixture')`;
		expect((await call("PUT", `/jemma/api/unmarking/${repositoryRid}/${first}/mode`, "STRICT")).status).toBe(204);
		expect((await call("POST", `/jemma/api/unmarking/${repositoryRid}/modes`, [first, second])).body).toEqual({ [first]: "STRICT", [second]: "NEW_UNMARKINGS" });
		expect((await call("POST", `/jemma/api/unmarking/${repositoryRid}/validate-desired-unmarkings`, { branchName: "master", markingIds: [second] })).body).toEqual({ valid: false, invalidMarkingIds: [second] });
		expect((await call("POST", `/jemma/api/unmarking/${pullRequestRid}`, { markingId: first })).status).toBe(204);
		expect((await call("GET", `/jemma/api/unmarking/${pullRequestRid}/avenues`)).body.avenues[0]).toMatchObject({ markingId: first, mode: "STRICT", approval: { approved: true, reviewer: currentUser().id } });
		expect((await call("POST", `/jemma/api/unmarking/${pullRequestRid}/batch`, { approvals: [{ markingId: second }, { markingId: first, approved: false }] })).status).toBe(204);
		expect((await call("GET", `/jemma/api/unmarking/${pullRequestRid}/avenues`)).body.avenues).toMatchObject([{ markingId: first, approval: { approved: false } }, { markingId: second, approval: { approved: true } }]);
		expect((await call("POST", `/jemma/api/unmarking/${pullRequestRid}/dismiss`, { markingId: first })).status).toBe(204);
		expect((await call("GET", `/jemma/api/unmarking/${pullRequestRid}/avenues`)).body.avenues[0]).not.toHaveProperty("approval");
		const approvals = await pg`select marking_id, approved from jemma_unmarking_approvals where pull_request_rid = ${pullRequestRid}`;
		expect(approvals).toEqual([{ marking_id: second, approved: true }]);
		expect((await call("GET", `/jemma/api/unmarking/${repositoryRid}`)).body).toEqual({});
		await pg`update stemma_pull_requests set status = 'MERGED' where rid = ${pullRequestRid}`;
		expect((await call("POST", `/jemma/api/unmarking/${pullRequestRid}/dismiss`, { markingId: second })).status).toBe(400);
		expect((await call("GET", `/jemma/api/unmarking/${repositoryRid}`)).body).toEqual({ master: [second] });
		expect((await call("POST", `/jemma/api/unmarking/${repositoryRid}/validate-desired-unmarkings`, { branchName: "master", markingIds: [second] })).body).toEqual({ valid: true, invalidMarkingIds: [] });
		expect((await call("POST", `/jemma/api/unmarking/${repositoryRid}/validate-desired-unmarkings`, { branchName: "other", markingIds: [second] })).body).toEqual({ valid: false, invalidMarkingIds: [second] });
	} finally {
		await kvSet("multipass-markings", "state", markingState ?? { markings: [] });
		await pg`delete from stemma_pull_requests where rid = ${pullRequestRid}`;
		await pg`delete from jemma_unmarking_modes where repository_rid = ${repositoryRid}`;
		resources.splice(resources.findIndex((r) => r.rid === repositoryRid), 1);
	}
});
