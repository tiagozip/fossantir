import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { fallbackUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

test("persists redaction settings separately for each organization", async () => {
	const call = async (method: string, org: string, input = {}) => {
		const path = `/notifications/api/settings/redaction/${org}`;
		const url = new URL(path, "http://localhost");
		const response = await dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, body: method === "PUT" ? JSON.stringify(input) : undefined }), url, path);
		expect(response?.status).toBe(200);
		if (!response) throw new Error(`Unhandled ${path}`);
		return response.json();
	};
	const org = crypto.randomUUID();
	const settings = { allowEveryone: false, allowedDomains: ["example.test"], allowedGroups: [], allowIssuesEmailsForEveryone: true, allowOverrideNotificationRedaction: [] };
	expect(await call("GET", org)).toEqual({ redactionSetting: null });
	await call("PUT", org, { redactionSetting: settings });
	expect(await call("GET", org)).toEqual({ redactionSetting: settings });
	expect(await kvGet("notifications-redaction", org)).toEqual(settings);
	expect(await call("GET", `${org}-other`)).toEqual({ redactionSetting: null });
	await call("PUT", org, { redactionSetting: { ...settings, allowEveryone: true } });
	expect(await call("GET", org)).toEqual({ redactionSetting: { ...settings, allowEveryone: true } });
	expect(await call("GET", `${org}-other`)).toEqual({ redactionSetting: null });
});

test("an administrator of one organization cannot read or change another organization's redaction", async () => {
	const own = createOrganization(`own-${crypto.randomUUID()}`);
	const other = createOrganization(`other-${crypto.randomUUID()}`);
	const person = await createUser({ username: `redaction-${crypto.randomUUID()}` });
	setOrganizationMembers(own.rid, [person.id]);
	const call = async (method: string, rid: string) => {
		const url = new URL(`/notifications/api/settings/redaction/${rid}`, "http://localhost");
		const response = await dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, body: method === "PUT" ? JSON.stringify({ redactionSetting: { allowEveryone: true } }) : undefined }), url, url.pathname);
		return response?.status;
	};
	await userContext.run({ ...fallbackUser, id: person.id, isAdmin: false, roles: ["organization-administrator"] }, async () => {
		expect(await call("PUT", own.rid)).toBe(200);
		expect(await call("PUT", other.rid)).toBe(403);
		expect(await call("GET", other.rid)).toBe(403);
	});
	expect(await kvGet("notifications-redaction", own.rid)).toEqual({ allowEveryone: true });
	expect(await kvGet("notifications-redaction", other.rid)).toBeUndefined();
});
