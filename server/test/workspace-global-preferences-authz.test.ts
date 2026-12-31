import { expect, test } from "bun:test";
import { fallbackUser, userContext } from "../lib/current-user";
import workspace from "../services/workspace";
import { operationRequest } from "./operation-request";

const admin = { ...fallbackUser, id: crypto.randomUUID(), isAdmin: true };
const member = { ...fallbackUser, id: crypto.randomUUID(), isAdmin: false };
const asAdmin = <T>(run: () => Promise<T>) => userContext.run(admin, run);
const asMember = <T>(run: () => Promise<T>) => userContext.run(member, run);

test("only admins can write the global user preferences everyone reads", async () => {
	const pref = { tablePreferences: [{ id: `admin-${crypto.randomUUID()}` }] };
	await asAdmin(() => operationRequest(workspace, "/user-preferences/global", "POST", pref));
	expect(await asMember(() => operationRequest(workspace, "/user-preferences/global", "GET"))).toEqual(pref);
	expect(await asMember(() => operationRequest(workspace, "/user-preferences/global/hasWritePermissions", "GET"))).toBe(false);
	expect(await asAdmin(() => operationRequest(workspace, "/user-preferences/global/hasWritePermissions", "GET"))).toBe(true);

	await asMember(() =>
		operationRequest(workspace, "/user-preferences/global", "POST", { tablePreferences: [{ id: "planted" }] }, 403),
	);
	await asMember(() =>
		operationRequest(workspace, "/user-preferences/v2/global", "PUT", { tablePreferences: [{ id: "planted" }] }, 403),
	);
	await asMember(() => operationRequest(workspace, "/user-preferences/global", "DELETE", undefined, 403));
	expect(await asAdmin(() => operationRequest(workspace, "/user-preferences/global", "GET"))).toEqual(pref);

	const own = { tablePreferences: [{ id: "mine" }] };
	await asMember(() => operationRequest(workspace, "/user-preferences", "POST", own));
	expect(await asMember(() => operationRequest(workspace, "/user-preferences", "GET"))).toEqual(own);
	expect(await asAdmin(() => operationRequest(workspace, "/user-preferences", "GET"))).toEqual({ tablePreferences: [] });
});
