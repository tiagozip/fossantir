import { expect, test } from "bun:test";
import { org } from "../lib/store";
import carbon from "../services/carbon";

const call = async (method: string, path: string, value?: unknown) => {
	const url = new URL(`/carbon-server/api${path}`, "http://localhost");
	const response = await carbon.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => value });
	if (!response) throw new Error(`Unhandled ${path}`);
	return response;
};

test("organization editors update persists deduplicated groups", async () => {
	const base = `/configuration/organization/${org.rid}/editors`;
	const update = `/configuration/organization/${org.rid}/editors/update`;
	const groups = [`group-${crypto.randomUUID()}`, `group-${crypto.randomUUID()}`];
	expect((await call("POST", update, { groupsWhoAreEditors: [groups[0], groups[1], groups[0]] })).status).toBe(200);
	expect(await (await call("GET", base)).json()).toEqual({ groupsWhoAreEditors: groups });
	expect((await call("POST", update, { groupsWhoAreEditors: [4] })).status).toBe(400);
	expect(await (await call("GET", base)).json()).toEqual({ groupsWhoAreEditors: groups });
});
