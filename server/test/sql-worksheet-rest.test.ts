import { expect, test } from "bun:test";
import { worksheetStalenessEndpoint } from "../../scripts/operations/worksheet-staleness-endpoints";
import { kvGet } from "../db";
import { fallbackUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

await loadServices();

const prefix = "/foundry-sql-server/api";
const call = async (method: string, path: string, payload?: unknown) => {
	const url = new URL(`http://localhost${prefix}${path}`);
	const response = await dispatch(new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: payload === undefined ? undefined : JSON.stringify(payload),
	}), url, url.pathname);
	expect(response).toBeDefined();
	return { status: response?.status, data: await response?.json() };
};

test("worksheet REST writes, stages, versions, resolves, and deletes private scratch", async () => {
	const created = await call("POST", "/worksheets/create", { name: "Scratch", content: "SELECT 17", location: { scratch: true } });
	expect(created.status).toBe(200);
	const rid = created.data.rid;
	expect(worksheetStalenessEndpoint("SqlWorksheetService", "/worksheets/create")).toBe("foundrySqlServerApi");
	expect(created.data.latestVersionV2.content).toBe("SELECT 17");
	const path = `/worksheets/${rid}`;
	expect((await call("GET", path)).data.latestVersionV2.content).toBe("SELECT 17");
	expect((await call("GET", "/worksheets/scratch")).data.values.map((v: { rid: string }) => v.rid)).toContain(rid);
	expect((await call("PUT", "/worksheets/staging/update", { worksheetRid: rid, content: "SELECT 99", expectedVersionId: "99" })).status).toBe(409);
	const staged = await call("PUT", "/worksheets/staging/update", { worksheetRid: rid, content: "SELECT 18", expectedVersionId: "1" });
	expect(staged.data.userStagingV2.content).toBe("SELECT 18");
	expect((await call("GET", `${path}?includeStaging=true`)).data.userStagingV2.content).toBe("SELECT 18");
	const cleared = await call("PUT", "/worksheets/staging/clear", { worksheetRid: rid });
	expect(cleared.data.userStagingV2).toBeNull();
	await call("PUT", "/worksheets/staging/update", { worksheetRid: rid, content: "SELECT 19" });
	const committed = await call("PUT", "/worksheets/staging/commit", { worksheetRid: rid });
	expect(committed.status).toBe(200);
	expect(committed.data.latestVersionV2.content).toBe("SELECT 19");
	const persisted = await kvGet<Array<[string, { versions: { content: string }[] }]>>("sql-studio", "worksheets");
	expect(persisted?.find(([id]) => id === rid)?.[1].versions.map((v) => v.content)).toEqual(["SELECT 17", "SELECT 19"]);
	const updated = await call("PUT", "/worksheets/update", { worksheetRid: rid, content: "SELECT 20", name: "Changed" });
	expect(updated.data.latestVersionV2.sequenceId).toBe(3);
	expect((await call("GET", `${path}?version=1`)).data.versionV2.content).toBe("SELECT 17");
	expect((await call("GET", `/worksheets/${rid}/history`)).data.values.map((v: { content: string }) => v.content)).toEqual(["SELECT 20", "SELECT 19", "SELECT 17"]);
	expect((await call("POST", `/worksheets/${rid}/history/ref`, { versionId: "2" })).data.values.map((v: { content: string }) => v.content)).toEqual(["SELECT 19", "SELECT 17"]);
	expect((await call("GET", `/worksheets/${rid}/merge-base?version=3&baseVersion=1`)).data.content).toBe("SELECT 17");
	expect((await call("PUT", "/worksheets/get/bulk", { worksheetRids: [rid, "missing"] })).data[rid].name).toBe("Changed");
	expect((await call("PUT", "/worksheets/resolve/bulk", { worksheetRids: [{ worksheetRid: rid, version: "1" }] })).data[rid].content).toBe("SELECT 17");
	expect((await call("DELETE", `/worksheets/scratch/bulk?worksheetRids=${encodeURIComponent(rid)}`)).status).toBe(200);
	expect((await call("GET", path)).status).toBe(404);
	const afterDelete = await kvGet<Array<[string, unknown]>>("sql-studio", "worksheets");
	expect(afterDelete?.some(([id]) => id === rid)).toBe(false);
});

test("worksheet branch staging, history and bulk resolution stay isolated", async () => {
	const created = await call("POST", "/worksheets/create", { name: "Branch test", content: "SELECT 1" });
	const worksheetRid = created.data.rid;
	const path = `/worksheets/${worksheetRid}`;
	await call("PUT", "/worksheets/staging/update", { worksheetRid, branchRid: "feature", content: "SELECT 2" });
	expect((await call("GET", `${path}?includeStaging=true`)).data.userStagingV2).toBeNull();
	expect((await call("GET", `${path}?branchRid=feature&includeStaging=true`)).data.userStagingV2.content).toBe("SELECT 2");
	await call("PUT", "/worksheets/staging/commit", { worksheetRid, branchRid: "feature" });
	expect((await call("GET", path)).data.latestVersionV2.content).toBe("SELECT 1");
	expect((await call("GET", `${path}/history?branchRid=feature`)).data.values.map((v: { content: string }) => v.content)).toEqual(["SELECT 2", "SELECT 1"]);
	expect((await call("POST", `${path}/history/ref`, { branchRid: "feature", versionId: "1" })).data.values).toHaveLength(1);
	expect((await call("GET", `${path}/merge-base?branchRid=feature&version=2&baseVersion=1`)).data.content).toBe("SELECT 1");
	expect((await call("PUT", "/worksheets/resolve/bulk", { branchRid: "feature", worksheetRids: [worksheetRid] })).data[worksheetRid].content).toBe("SELECT 2");
	expect((await call("PUT", "/worksheets/get/bulk", { worksheetRids: [worksheetRid] })).data[worksheetRid].latestVersionV2.content).toBe("SELECT 1");
	await call("DELETE", `/worksheets/scratch/bulk?branchRid=feature&worksheetRids=${encodeURIComponent(worksheetRid)}`);
	expect((await call("GET", path)).data.latestVersionV2.content).toBe("SELECT 1");
	await call("DELETE", `/worksheets/scratch/bulk?worksheetRids=${encodeURIComponent(worksheetRid)}`);
	expect((await call("GET", path)).status).toBe(404);
});

test("scratch worksheet can be saved to an existing Compass folder", async () => {
	const created = await call("POST", "/worksheets/create", { name: "Saved", content: "SELECT 42" });
	const result = await call("POST", "/worksheets/scratch/save", { worksheetRid: created.data.rid, name: "Report", folderRid: "ri.compass.main.folder.proj-demo" });
	expect(result.data.metadata.path).toContain("Report");
	expect((await call("GET", `/worksheets/${created.data.rid}`)).data.metadata.name).toBe("Report");
	const stored = await kvGet<Array<[string, { name: string }]>>("sql-studio", "worksheets");
	expect(stored?.find(([rid]) => rid === created.data.rid)?.[1].name).toBe("Report");
	expect((await call("GET", "/worksheets/scratch")).data.values.map((item: { rid: string }) => item.rid)).not.toContain(created.data.rid);
	await call("DELETE", `/worksheets/scratch/bulk?worksheetRids=${encodeURIComponent(created.data.rid)}`);
	expect((await call("GET", `/worksheets/${created.data.rid}`)).data.metadata.name).toBe("Report");
});

test("scratch ownership protects reads, bulk resolution, drafts and deletion", async () => {
	const created = await call("POST", "/worksheets/create", { name: "Private", content: "SELECT 31" });
	const worksheetRid = created.data.rid;
	await call("PUT", "/worksheets/staging/update", { worksheetRid, content: "SELECT 32" });
	await userContext.run({ ...fallbackUser, id: `other-${crypto.randomUUID()}`, isAdmin: false }, async () => {
		expect((await call("GET", `/worksheets/${worksheetRid}`)).status).toBe(404);
		expect((await call("GET", "/worksheets/scratch")).data.values.map((item: { rid: string }) => item.rid)).not.toContain(worksheetRid);
		expect((await call("PUT", "/worksheets/get/bulk", { worksheetRids: [worksheetRid] })).data).toEqual({});
		expect((await call("PUT", "/worksheets/resolve/bulk", { worksheetRids: [worksheetRid] })).data).toEqual({});
		expect((await call("PUT", "/worksheets/staging/update", { worksheetRid, content: "SELECT 0" })).status).toBe(404);
		await call("DELETE", `/worksheets/scratch/bulk?worksheetRids=${encodeURIComponent(worksheetRid)}`);
	});
	const retained = await call("GET", `/worksheets/${worksheetRid}?includeStaging=true`);
	expect(retained.data.latestVersionV2.content).toBe("SELECT 31");
	expect(retained.data.userStagingV2.content).toBe("SELECT 32");
	await call("PUT", "/worksheets/staging/clear", { worksheetRid });
	const persisted = await kvGet<Array<[string, { stagingByUser: Record<string, unknown> }]>>("sql-studio", "worksheets");
	expect(persisted?.find(([rid]) => rid === worksheetRid)?.[1].stagingByUser?.[fallbackUser.id]).toBeUndefined();
	await call("DELETE", `/worksheets/scratch/bulk?worksheetRids=${encodeURIComponent(worksheetRid)}`);
});

test("branch names that shadow object prototype keys get their own worksheet history", async () => {
	const created = await call("POST", "/worksheets/create", { name: "Prototype branch", content: "SELECT 5" });
	const worksheetRid = created.data.rid;
	const path = `/worksheets/${worksheetRid}`;
	await call("PUT", "/worksheets/update", { worksheetRid, branchRid: "feature", content: "SELECT 7" });
	expect((await call("GET", `${path}/history?branchRid=constructor`)).data.values.map((v: { content: string }) => v.content)).toEqual(["SELECT 5"]);
	expect((await call("PUT", "/worksheets/update", { worksheetRid, branchRid: "constructor", content: "SELECT 6" })).status).toBe(200);
	expect((await call("GET", `${path}/history?branchRid=constructor`)).data.values.map((v: { content: string }) => v.content)).toEqual(["SELECT 6", "SELECT 5"]);
	expect((await call("GET", `${path}/history`)).data.values.map((v: { content: string }) => v.content)).toEqual(["SELECT 5"]);
	const stored = await kvGet<Array<[string, { branches?: Record<string, { versions: unknown[] }> }]>>("sql-studio", "worksheets");
	expect(Object.hasOwn(stored?.find(([rid]) => rid === worksheetRid)?.[1].branches ?? {}, "constructor")).toBe(true);
	await call("DELETE", `/worksheets/scratch/bulk?worksheetRids=${encodeURIComponent(worksheetRid)}`);
});
