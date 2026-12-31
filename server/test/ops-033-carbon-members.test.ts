import { expect, test } from "bun:test";
import carbon from "../services/carbon";

const call = async (method: string, path: string, payload?: unknown) => {
 const url = new URL(`/carbon-server/api${path}`, "http://localhost");
 const response = await carbon.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => payload });
 if (!response) throw new Error(`unhandled ${path}`);
 return response;
};

test("workspace members reflect saved group membership", async () => {
 const created = await (await call("POST", "/configuration/workspacesV2/create", { displayMetadata: { title: "Members test" } })).json();
 const path = `/configuration/workspace/${created.workspace.rid}/members`;
 expect(await (await call("GET", path)).json()).toEqual({ groupsWhoAreMembers: [] });
 const groups = [`group-${crypto.randomUUID()}`];
 expect((await call("POST", `${path}/update`, { groupsWhoAreMembers: groups })).status).toBe(200);
 expect(await (await call("GET", path)).json()).toEqual({ groupsWhoAreMembers: groups });
});
