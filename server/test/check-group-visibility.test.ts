import { beforeAll, expect, test } from "bun:test";
import type { CurrentUser } from "../lib/current-user";
import { loadServices } from "../router";
import { call, newUser } from "./sec-svc-21-helpers";

const base = "/data-health/api/checkgroups";
let owner: CurrentUser;
let other: CurrentUser;

beforeAll(async () => {
	await loadServices();
	owner = await newUser("group-owner");
	other = await newUser("group-other");
});

test("a check group is readable only with a grant on it", async () => {
	const { rid } = await (await call(owner, "POST", base, { checkGroupName: "private group", checkGroupIntent: "secret" })).json();
	const listed = async (user: CurrentUser) =>
		(await (await call(user, "GET", `${base}/all`)).json()).some((group: { checkGroupRid: string }) => group.checkGroupRid === rid);
	const paths = [`${base}/${rid}`, `${base}/${rid}/checks`, `${base}/${rid}/permission/users`];

	expect(await listed(owner)).toBe(true);
	expect(await listed(other)).toBe(false);
	expect(await (await call(other, "POST", `${base}/bulk/get`, [rid])).json()).toEqual({});
	for (const path of paths) {
		expect((await call(owner, "GET", path)).status).toBe(200);
		const refused = await call(other, "GET", path);
		expect(refused.status).toBe(404);
		expect((await refused.json()).errorName).toBe("CheckGroupsService:CheckGroupNotFound");
	}

	await call(owner, "POST", `${base}/${rid}/permission/set`, {
		usersToSetPermission: [{ checkGroupPermission: "VIEW", allowedUsers: [other.id], allowedGroups: [] }],
	});
	expect(await listed(other)).toBe(true);
	expect((await (await call(other, "POST", `${base}/bulk/get`, [rid])).json())[rid].checkGroupName).toBe("private group");
	for (const path of paths) expect((await call(other, "GET", path)).status).toBe(200);
	expect((await call(other, "POST", `${base}/${rid}`, { checkGroupName: "renamed" })).status).toBe(403);
});
