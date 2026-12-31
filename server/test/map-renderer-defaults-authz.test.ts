import { expect, test } from "bun:test";
import { fallbackUser, userContext } from "../lib/current-user";
import service from "../services/map-rendering-api";

const call = (path: string, method: string, input: unknown) => {
	const url = new URL(`http://localhost${service.prefix}${path}`);
	return service.handle({
		url,
		path: url.pathname,
		method,
		req: new Request(url, { method }),
		body: async () => input,
	});
};

const member = {
	id: crypto.randomUUID(),
	username: "member",
	displayName: "Member",
	email: "",
	isAdmin: false,
	roles: ["organization-group-administrator"],
};

test("only instance admins can publish shared renderer defaults", async () => {
	const inputType = { type: "objectType", objectType: crypto.randomUUID() };
	const publish = (items: Record<string, unknown>) =>
		call("/renderer-set/defaults/update", "POST", { inputType, definition: { items } });
	const read = () => call("/renderer-set/load", "PUT", {
		ref: { type: "defaults", defaults: { inputType } },
	});
	expect((await userContext.run(fallbackUser, () => publish({ base: { color: "blue" } })))?.status).toBe(204);
	await userContext.run(member, async () => {
		expect((await publish({}))?.status).toBe(403);
		const response = await read();
		expect(response?.status).toBe(200);
		if (!response) throw new Error("unhandled renderer lookup");
		expect((await response.json()).definition.items).toEqual({ base: { color: "blue" } });
	});
});
