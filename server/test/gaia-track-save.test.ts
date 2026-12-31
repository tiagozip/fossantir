import { expect, test } from "bun:test";
import { fallbackUser, userContext } from "../lib/current-user";
import { gothamApi } from "../lib/gotham-store";

const prefs = async (id: string, patch?: Record<string, unknown>) => {
	const path = "/gotham/api/users/me/prefs";
	const response = await userContext.run({ ...fallbackUser, id }, () => gothamApi(path, patch ? "PUT" : "GET", new URL(path, "http://localhost"), async () => patch));
	return response?.json();
};

test("track membership survives a reload without changing other users or favorites", async () => {
	const user = crypto.randomUUID();
	const trackIds = ['["fleet","van-7"]'];
	await prefs(user, { favorites: ["buses"] });
	await prefs(user, { trackIds });
	expect(await prefs(user)).toMatchObject({ trackIds, favorites: ["buses"] });
	expect((await prefs(crypto.randomUUID())).trackIds ?? []).toEqual([]);
	await prefs(user, { trackIds: [] });
	expect((await prefs(user)).trackIds).toEqual([]);
	const toggle = (key: string, member: boolean) => userContext.run({ ...fallbackUser, id: user }, () => gothamApi("/gotham/api/users/me/prefs/track-membership", "POST", new URL("http://localhost/gotham/api/users/me/prefs/track-membership"), async () => ({ key, member })));
	const [a, b] = await Promise.all([toggle('["fleet","van-1"]', true), toggle('["fleet","van-2"]', true)]);
	expect(a?.status).toBe(200);
	expect(b?.status).toBe(200);
	expect(((await prefs(user)).trackIds ?? []).toSorted()).toEqual(['["fleet","van-1"]', '["fleet","van-2"]']);
	await toggle('["fleet","van-2"]', true);
	expect((await prefs(user)).trackIds).toEqual(['["fleet","van-1"]', '["fleet","van-2"]']);
	expect((await prefs(user)).favorites).toEqual(["buses"]);
	const invalid = await toggle("", true);
	expect(invalid?.status).toBe(400);
	const removed = await toggle('["fleet","van-1"]', false);
	expect(await removed?.json()).toEqual({ trackIds: ['["fleet","van-2"]'] });
	await prefs(user, { trackIds: "corrupt" });
	const recovered = await toggle('["fleet","van-9"]', true);
	expect(recovered?.status).toBe(200);
	expect(await recovered?.json()).toEqual({ trackIds: ['["fleet","van-9"]'] });
});
