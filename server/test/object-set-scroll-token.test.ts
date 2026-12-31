import { beforeAll, expect, test } from "bun:test";
import { fallbackUser, userContext } from "../lib/current-user";
import { registerExtraSeed } from "../lib/seed-extra";
import { dispatch, loadServices } from "../router";

beforeAll(async () => {
	await loadServices();
	registerExtraSeed();
});

const call = async (path: string, value: unknown) => {
	const url = new URL(`http://localhost/object-set-service/api/scroll${path}`);
	const response = await dispatch(
		new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(value) }),
		url,
		url.pathname,
	);
	if (!response) throw new Error(`unhandled ${path}`);
	return response;
};

const objectSet = { type: "base", base: { objectTypeId: "orders" } };

test("next scroll resumes from the token alone and walks every object once", async () => {
	const first = await (await call("/initial", { objectSet, pageSize: 7 })).json();
	expect(first.objects).toHaveLength(7);
	const seen = first.objects.map((object: { rid?: string; objectRid?: string }) => object.objectRid ?? object.rid);
	let { scrollToken } = first;
	while (scrollToken && seen.length <= first.totalCount) {
		const response = await call("/next", { scrollToken });
		expect(response.status).toBe(200);
		const page = await response.json();
		seen.push(...page.objects.map((object: { rid?: string; objectRid?: string }) => object.objectRid ?? object.rid));
		scrollToken = page.scrollToken;
	}
	expect(seen).toHaveLength(first.totalCount);
	expect(new Set(seen).size).toBe(first.totalCount);
});

test("locator scroll resumes from the token alone", async () => {
	const first = await (await call("/locators/initial", { objectSet, pageSize: 2 })).json();
	const second = await (await call("/locators/next", { scrollToken: first.scrollToken })).json();
	expect(second.locators).toHaveLength(2);
	expect(second.locators[0].objectRid).not.toBe(first.locators[0].objectRid);
});

test("another user cannot continue a scroll and unknown tokens are not found", async () => {
	const first = await (await call("/initial", { objectSet, pageSize: 2 })).json();
	const denied = await userContext.run({ ...fallbackUser, id: "another-user" }, () => call("/next", { scrollToken: first.scrollToken }));
	expect(denied.status).toBe(404);
	expect((await call("/next", { scrollToken: "invalid" })).status).toBe(404);
});
