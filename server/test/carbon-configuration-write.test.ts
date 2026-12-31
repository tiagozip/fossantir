import { expect, test } from "bun:test";
import { pg } from "../db";
import carbon from "../services/carbon";

const call = async (path: string, value: unknown) => {
 const url = new URL(`/carbon-server/api${path}`, "http://localhost");
 const response = await carbon.handle({ path: url.pathname, url, method: "POST", req: new Request(url, { method: "POST" }), body: async () => value });
 if (!response) throw new Error(`unhandled ${path}`);
 expect(response.status).toBe(200);
 return response.json();
};

test("legacy workspace writes persist versioned configurations", async () => {
 const title = `write-${crypto.randomUUID().slice(0, 8)}`;
 const { workspace } = await call("/configuration/workspaces/create", { displayMetadata: { title }, configuration: { parameters: ["first"] } });
 expect((await pg`select configuration from carbon_workspace_versions where rid = ${workspace.rid} and version = 1`)[0].configuration.parameters).toEqual(["first"]);
 const updated = await call(`/configuration/workspace/${workspace.rid}/update`, { expectedCurrentVersion: 1, displayMetadata: { title }, configuration: { parameters: ["second"] } });
 expect(updated.newVersion).toBe(2);
 expect((await pg`select configuration from carbon_workspace_versions where rid = ${workspace.rid} and version = 2`)[0].configuration.parameters).toEqual(["second"]);
});
