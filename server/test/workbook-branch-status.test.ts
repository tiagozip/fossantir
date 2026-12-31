import { expect, test } from "bun:test";
import { kvGet, kvSet } from "../db";
import { fallbackUser, userContext } from "../lib/current-user";
import vector from "../services/vector";

const call = async (method: string, path: string, input?: unknown) => {
	const url = new URL(`http://localhost/vector/api${path}`);
	const response = await vector.handle({ method, path: url.pathname, url, req: new Request(url, { method }), body: async () => input });
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};
const read = async (path: string) => (await call("GET", path)).json();

test("workbook branch listing changes as branches are created and removed", async () => {
	const created = await (await call("POST", "/workbooks", { name: "branch status", parentFolderRid: "ri.compass.main.folder.0" })).json();
	const rid = created.workbook.rid;
	expect((await read(`/workbooks/${rid}/branches`)).values.map((branch: { name: string }) => branch.name)).toEqual(["master"]);
	await call("POST", `/workbooks/${rid}/branches`, { name: "feature" });
	const listed = await read(`/workbooks/${rid}/branches`);
	expect(listed.values.map((branch: { name: string }) => branch.name)).toEqual(["master", "feature"]);
	expect(listed.decoratedBranchDetails[1].detail.branch).toBe("feature");
	await call("DELETE", `/workbooks/${rid}/branches/feature`);
	expect((await read(`/workbooks/${rid}/branches`)).decoratedBranchDetails).toHaveLength(1);
});

test("branch edit leases persist and distinguish owners, expiry and contention", async () => {
	const created = await (await call("POST", "/workbooks", { name: "leases", parentFolderRid: "ri.compass.main.folder.0" })).json();
	const rid = created.workbook.rid;
	const path = `/workbooks/${rid}/branches/master/lock`;
	const key = JSON.stringify([rid, "master"]);
	expect(await read(path)).toEqual({ lockStatus: "UNLOCKED" });
	expect((await call("PUT", path)).status).toBe(204);
	expect(await read(path)).toEqual({ lockStatus: "LOCKED_BY_ME" });
	expect((await kvGet<{ owner: string }>("vector-branch-locks", key))?.owner).toBe(fallbackUser.id);
	await userContext.run({ ...fallbackUser, id: "other-user", username: "other" }, async () => {
		expect(await read(path)).toEqual({ lockStatus: "LOCKED", lockOwner: fallbackUser.username });
		expect((await call("PUT", path)).status).toBe(409);
		await call("DELETE", path);
		expect((await read(path)).lockStatus).toBe("LOCKED");
	});
	await call("DELETE", path);
	expect(await read(path)).toEqual({ lockStatus: "UNLOCKED" });
	await kvSet("vector-branch-locks", key, { owner: "old", username: "old", expiresAt: Date.now() - 1 });
	expect(await read(path)).toEqual({ lockStatus: "UNLOCKED" });
	expect((await call("PUT", path)).status).toBe(204);
	expect(await read(path)).toEqual({ lockStatus: "LOCKED_BY_ME" });
});
