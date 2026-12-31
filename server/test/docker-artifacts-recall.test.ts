import { beforeAll, expect, test } from "bun:test";
import { pg } from "../db";
import { dispatch, loadServices } from "../router";

beforeAll(async () => {
	await loadServices();
});

const call = async (method: string, path: string, value?: unknown, init: RequestInit = {}) => {
	const url = new URL(`http://localhost/artifacts/api${path}`);
	const req = new Request(url, { method, ...init, body: init.body ?? (value === undefined || method === "GET" ? undefined : JSON.stringify(value)) });
	const response = await dispatch(req, url, url.pathname);
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};

test("docker recall routes persist status and reason in postgres", async () => {
	const created = await (await call("PUT", "/repositories", { name: `docker-recall-${crypto.randomUUID().slice(0, 8)}`, parentCompassRid: "ri.compass.main.folder.proj-demo", markings: [], classifications: [] })).json();
	const rid = created.artifactsRepositoryRid;
	const token = (await (await call("GET", `/repositories/${rid}/docker/token`)).json()).token;
	expect((await call("PUT", `/repositories/${rid}/contents/release/docker/team/service/1.2.3.tar`, undefined, { body: "image", headers: { "x-artifacts-token": token } })).status).toBe(200);
	const artifact = { repositoryRid: rid, imageId: { name: "team/service", version: "1.2.3" } };
	expect((await call("PUT", `/repositories/${rid}/contents/release/docker/team/service/1.2.4.tar`, undefined, { body: "image2", headers: { "x-artifacts-token": token } })).status).toBe(200);
	const otherArtifact = { repositoryRid: rid, imageId: { name: "team/service", version: "1.2.4" } };
	expect(await (await call("POST", "/docker/recalls/status", { artifact })).json()).toEqual({ recalled: false, recalledAt: null, reason: null });
	expect((await call("POST", "/docker/recalls/recall", { artifact, reason: "cve-2026" })).status).toBe(204);
	const recalled = await (await call("POST", "/docker/recalls/status", { artifact })).json();
	expect(recalled).toMatchObject({ recalled: true, reason: "cve-2026" });
	expect(await (await call("POST", "/docker/recalls/status", { artifact: otherArtifact })).json()).toEqual({ recalled: false, recalledAt: null, reason: null });
	expect(typeof recalled.recalledAt).toBe("string");
	expect((await pg`select recalled_reason from artifacts_objects where repository_rid = ${rid} and layout = 'docker' and recalled_reason is not null`)[0].recalled_reason).toBe("cve-2026");
	expect((await call("POST", "/docker/recalls/recall", { artifact, reason: "updated advisory" })).status).toBe(204);
	expect(await (await call("POST", "/docker/recalls/status", { artifact })).json()).toMatchObject({ recalled: true, reason: "updated advisory" });
	expect((await pg`select recalled_reason from artifacts_objects where repository_rid = ${rid} and layout = 'docker' and recalled_reason is not null`)[0].recalled_reason).toBe("updated advisory");
	expect((await call("POST", "/docker/recalls/unrecall", { artifact: { ...artifact, imageId: { name: "missing", version: "1" } } })).status).toBe(404);
	expect(await (await call("POST", "/docker/recalls/status", { artifact })).json()).toMatchObject({ recalled: true, reason: "updated advisory" });
	expect((await call("POST", "/docker/recalls/unrecall", { artifact })).status).toBe(204);
	expect(await (await call("POST", "/docker/recalls/status", { artifact })).json()).toEqual({ recalled: false, recalledAt: null, reason: null });
	expect(await pg`select recalled_reason, recalled_at from artifacts_objects where repository_rid = ${rid} and layout = 'docker'`).toEqual([
		{ recalled_reason: null, recalled_at: null },
		{ recalled_reason: null, recalled_at: null },
	]);
	expect((await call("POST", "/docker/recalls/recall", { artifact })).status).toBe(400);
	expect(await (await call("POST", "/docker/recalls/status", { artifact })).json()).toEqual({ recalled: false, recalledAt: null, reason: null });
	expect((await call("POST", "/docker/recalls/status", { artifact: { ...artifact, imageId: { name: "missing", version: "1" } } })).status).toBe(404);
	await pg`update artifacts_objects set recalled_reason = 'external recall', recalled_at = now() where repository_rid = ${rid} and layout = 'docker'`;
	expect(await (await call("POST", "/docker/recalls/status", { artifact })).json()).toMatchObject({ recalled: true, reason: "external recall" });
	expect((await call("POST", "/docker/recalls/unrecall", { artifact })).status).toBe(204);
	expect(await (await call("POST", "/docker/recalls/status", { artifact })).json()).toEqual({ recalled: false, recalledAt: null, reason: null });
	expect(await (await call("POST", "/docker/recalls/status", { artifact: otherArtifact })).json()).toMatchObject({ recalled: true, reason: "external recall" });
	await call("DELETE", `/repositories/${rid}`);
});
