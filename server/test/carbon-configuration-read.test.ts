import { expect, test } from "bun:test";
import carbon from "../services/carbon";

const call = async (method: string, path: string, value?: unknown) => {
 const url = new URL(`/carbon-server/api${path}`, "http://localhost");
 const response = await carbon.handle({ path: url.pathname, url, method, req: new Request(url, { method }), body: async () => value });
 if (!response) throw new Error(`unhandled ${path}`);
 expect(response.status).toBe(200);
 return response.json();
};

test("legacy workspace reads distinguish current and explicit versions", async () => {
 const { workspace } = await call("POST", "/configuration/workspacesV2/create", { displayMetadata: { title: "Original carbon title" } });
 await call("POST", `/configuration/workspaceV2/${workspace.rid}/update`, { expectedCurrentVersion: 1, displayMetadata: { title: "Changed carbon title" } });
 const current = await call("GET", `/configuration/workspace/${workspace.rid}`);
 const historical = await call("GET", `/configuration/workspace/${workspace.rid}/version/1`);
 expect(current.metadata.displayMetadata.title).toBe("Changed carbon title");
 expect(current.metadata.versionMetadata.version).toBe(2);
 expect(historical.metadata.displayMetadata.title).toBe("Original carbon title");
 expect(historical.metadata.versionMetadata.version).toBe(1);
});
