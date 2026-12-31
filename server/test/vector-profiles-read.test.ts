import { afterAll, beforeAll, expect, test } from "bun:test";
import { loadServices } from "../router";
import { accessFixture } from "./access-fixture";

const fixture = await accessFixture("profiles");
const { owner, other, admin, call, suffix } = fixture;
const mine = fixture.project("mine", owner);
const theirs = fixture.project("theirs", other);
const base = "/vector/api";
const enrollment = `ri.control-panel.main.enrollment.${suffix}`;

beforeAll(loadServices);
afterAll(fixture.cleanup);

const rids = async (user: typeof owner, path: string) => (await call(user, "GET", `${base}${path}`)).data.values.map((item: { rid: string }) => item.rid);

test("a profile of a private project is hidden until it is imported into a readable project", async () => {
	const { rid } = (await call(admin, "POST", `${base}/enrollment-profiles/${enrollment}`, { name: suffix, projectRid: mine, config: { defaultPins: {} } })).data;
	const shared = (await call(admin, "POST", `${base}/profiles`, { name: `shared-${suffix}` })).data.rid;
	expect(await rids(owner, "/profiles")).toContain(rid);
	expect(await rids(other, "/profiles")).not.toContain(rid);
	expect(await rids(other, "/profiles")).toContain(shared);
	expect(await rids(owner, `/enrollment-profiles/${enrollment}`)).toEqual([rid]);
	expect(await rids(other, `/enrollment-profiles/${enrollment}`)).toEqual([]);
	expect((await call(owner, "POST", `${base}/profile/${rid}/versions`, {})).data.values).toHaveLength(1);
	expect((await call(other, "POST", `${base}/profile/${rid}/versions`, {})).status).toBe(403);
	expect((await call(other, "GET", `${base}/profiles/${rid}`)).status).toBe(403);

	expect((await call(admin, "POST", `${base}/profiles/${rid}/importToProjects`, { projectRids: [theirs] })).status).toBe(200);
	expect(await rids(other, "/profiles")).toContain(rid);
	expect((await call(other, "GET", `${base}/profiles/${rid}`)).status).toBe(200);
	for (const item of [rid, shared]) expect((await call(admin, "DELETE", `${base}/profiles/${item}`)).status).toBe(204);
});
