import { expect, test } from "bun:test";
import { kvSet, pg } from "../db";
import { fallbackUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

await loadServices();
const call = async (method: string, path: string, value?: unknown, base = "/artifacts/api") => {
	const url = new URL(`http://localhost${base}${path}`);
	const response = await dispatch(new Request(url, { method, body: value === undefined ? undefined : JSON.stringify(value) }), url, url.pathname);
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};

test("container registry domain reads configured deployment state", async () => {
	await kvSet("artifacts", "container-registry", "registry.admin.test");
	const response = await call("GET", "/admin/container-registry");
	expect(response.status).toBe(200);
	expect(await response.json()).toBe("registry.admin.test");
	await kvSet("artifacts", "container-registry", "registry-changed.admin.test");
	expect(await (await call("GET", "/admin/container-registry")).json()).toBe("registry-changed.admin.test");
});

test("repository cleanup deletes only trashed repositories", async () => {
	const create = async () => {
		const response = await call("PUT", "/repositories", { name: `repo-${crypto.randomUUID()}`, parentCompassRid: "ri.compass.main.folder.home", markings: [], classifications: [] });
		expect(response.status).toBe(200);
		return (await response.json()).artifactsRepositoryRid as string;
	};
	const deleted = await create();
	const retained = await create();
	for (const rid of [deleted, retained]) {
		await pg`insert into artifacts_objects (repository_rid, layout, path, content, content_type, size_bytes) values (${rid}, 'conda', 'noarch/cleanup-1-0.tar.bz2', ${Buffer.from("test")}, 'application/octet-stream', 4)`;
	}
	expect((await call("POST", "/batch/trash/add", [deleted], "/compass/api")).status).toBe(200);
	const denied = await userContext.run({ ...fallbackUser, isAdmin: false }, () => call("POST", "/admin/clearDeletedRepositories", {}));
	expect(denied.status).toBe(403);
	const cleanup = await call("POST", "/admin/clearDeletedRepositories", {});
	expect(cleanup.status).toBe(200);
	const { clearedRepositoryRids } = await cleanup.json();
	expect(clearedRepositoryRids).toContain(deleted);
	expect(clearedRepositoryRids).not.toContain(retained);
	expect((await call("GET", `/repositories/${deleted}`)).status).toBe(404);
	const rows = await pg`select rid from artifacts_repositories where rid in (${deleted}, ${retained})`;
	expect(rows.map(row => row.rid)).toEqual([retained]);
	const objects = await pg`select repository_rid, content from artifacts_objects where repository_rid = any(${[deleted, retained]}::text[])`;
	expect(objects.map(row => row.repository_rid)).toEqual([retained]);
	expect(Buffer.from(objects[0].content).toString()).toBe("test");
	const repeat = await call("POST", "/admin/clearDeletedRepositories", {});
	expect(await repeat.json()).toEqual({ clearedRepositoryRids: [] });
	expect((await call("DELETE", `/repositories/${retained}`)).status).toBe(200);
});
