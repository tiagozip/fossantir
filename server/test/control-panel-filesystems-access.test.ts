import { afterAll, beforeAll, expect, test } from "bun:test";
import { loadServices } from "../router";
import { accessFixture } from "./access-fixture";

const fixture = await accessFixture("filesystems");
const { other, admin, call, suffix } = fixture;
const base = "/control-panel/api/filesystems";

beforeAll(loadServices);
afterAll(fixture.cleanup);

test("only an administrator can create, change, migrate or delete a file system", async () => {
	const source = (await call(admin, "POST", base, { name: `source-${suffix}` })).data.rid;
	const target = (await call(admin, "POST", base, { name: `target-${suffix}` })).data.rid;
	const organization = `ri.multipass..organization.${suffix}`;
	expect((await call(admin, "PUT", `${base}/${source}/add-organization/${organization}`)).status).toBe(200);
	const before = (await call(admin, "GET", base)).data;

	expect((await call(other, "POST", base, { name: "mine" })).status).toBe(403);
	expect((await call(other, "DELETE", `${base}/${source}`)).status).toBe(403);
	expect((await call(other, "POST", `${base}/migrate`, { sourceFileSystemRid: source, targetFileSystemRid: target })).status).toBe(403);
	expect((await call(other, "DELETE", `${base}/organizations/${organization}/marked-without-filesystem`)).status).toBe(403);
	expect((await call(other, "PUT", `${base}/${source}/mark-as-default`)).status).toBe(403);
	expect((await call(admin, "GET", base)).data).toEqual(before);

	expect((await call(other, "GET", `${base}/${source}`)).data.name).toBe(`source-${suffix}`);
	expect(Object.keys((await call(other, "PUT", `${base}/by-id`, [source])).data)).toEqual([source]);
	expect((await call(other, "PUT", `${base}/default/on-behalf-of`, { userId: other.id })).status).toBe(200);

	expect((await call(admin, "DELETE", `${base}/${source}`)).status).toBe(200);
	expect((await call(admin, "DELETE", `${base}/${target}`)).status).toBe(200);
	expect((await call(admin, "GET", `${base}/${source}`)).data.markedForDeletion).toBe(true);
});
