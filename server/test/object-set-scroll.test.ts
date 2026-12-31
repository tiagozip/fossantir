import { expect, test } from "bun:test";
import { registerExtraSeed } from "../lib/seed-extra";
import { userContext, fallbackUser } from "../lib/current-user";
import service from "../services/object-set-scroll";

registerExtraSeed();
const call = async (path: string, body: unknown) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const response = await service.handle({ path: url.pathname, url, method: "POST", req: new Request(url, { method: "POST" }), body: async () => body });
	if (!response) throw new Error(`unhandled ${path}`);
	return response;
};

test("locator scroll resumes the original query and rejects other users", async () => {
	const first = await (await call("/scroll/locators/initial", { objectSet: { type: "base", base: { objectTypeId: "orders" } }, pageSize: 2 })).json();
	expect(first.locators).toHaveLength(2);
	expect(first.locators[0].objectRid).toBeString();
	expect(first.scrollToken).toBeString();
	const denied = await userContext.run({ ...fallbackUser, id: "another-user" }, () => call("/scroll/locators/next", { scrollToken: first.scrollToken }));
	expect(denied.status).toBe(404);
	expect((await call("/scroll/next", { scrollToken: first.scrollToken })).status).toBe(404);
	const second = await (await call("/scroll/locators/next", { scrollToken: first.scrollToken })).json();
	expect(second.locators).toHaveLength(2);
	expect(second.locators[0].objectRid).not.toBe(first.locators[0].objectRid);
	expect(second.totalCount).toBe(first.totalCount);
});

test("scroll cursors page real object sets and are scoped to the user", async () => {
	const first = await (await call("/scroll/initial", { objectSet: { type: "base", base: { objectTypeId: "orders" } }, pageSize: 2 })).json();
	expect(first.objects).toHaveLength(2);
	expect(first.totalCount).toBeGreaterThan(2);
	expect(first.scrollToken).toBeString();
	const denied = await userContext.run({ ...fallbackUser, id: "another-user" }, () => call("/scroll/next", { scrollToken: first.scrollToken }));
	expect(denied.status).toBe(404);
	const second = await (await call("/scroll/next", { scrollToken: first.scrollToken })).json();
	expect(second.objects).toHaveLength(2);
	expect(second.objects[0]).not.toEqual(first.objects[0]);
	expect(second.totalCount).toBe(first.totalCount);
	expect((await call("/scroll/next", { scrollToken: "invalid" })).status).toBe(404);
});
