import { expect, test } from "bun:test";
import carbon from "../services/carbon";

const call = async (method: string, path: string, value: unknown = {}) => {
 const url = new URL(`/carbon-server/api${path}`, "http://localhost");
 const response = await carbon.handle({ path: url.pathname, url, method, req: new Request(url, { method }), body: async () => value });
 if (!response) throw new Error(`unhandled ${path}`);
 return response;
};

test("resource updates read persisted content, archive filters and unseen changes", async () => {
 const rid = `ri.carbon.main.workspace.${crypto.randomUUID()}`;
 const contentRid = `ri.updates.main.content.${crypto.randomUUID()}`;
 const archivedRid = `ri.updates.main.content.${crypto.randomUUID()}`;
 const content = { resourceRid: rid, contentRid, title: "Real update", description: "Changed data" };
 expect((await call("PUT", `/resource-updates/${rid}/write`, { updates: [
 { type: "archivableWelcomePageUpdateContent", archivableWelcomePageUpdateContent: { welcomePageUpdateContent: content, toBeArchived: false } },
 { type: "archivableWelcomePageUpdateContent", archivableWelcomePageUpdateContent: { welcomePageUpdateContent: { ...content, contentRid: archivedRid, title: "Archived" }, toBeArchived: true } }
 ] })).status).toBe(200);
 const stored = await (await call("GET", `/resource-updates/${contentRid}/content`)).json();
 expect(stored.content).toEqual(content);
 const current = await (await call("GET", `/resource-updates/${rid}`)).json();
 expect(current.updates.welcomePage).toEqual([content]);
 const all = await (await call("POST", `/resource-updates/${rid}/all`, { filterToArchivedOnly: true })).json();
 expect(all.updateElements).toHaveLength(1);
 expect(all.updateElements[0].welcomePageUpdateContent.title).toBe("Archived");
 expect(all.updateElements[0].welcomePageUpdateContent.archivedAt).toBeTruthy();
 const unseen = await (await call("POST", `/resource-updates/${rid}/new`, "1970-01-01T00:00:00Z")).json();
 expect(unseen.updates.welcomePage).toEqual([content]);
 const seen = await (await call("POST", `/resource-updates/${rid}/new`, "2100-01-01T00:00:00Z")).json();
 expect(seen.updates.welcomePage).toEqual([]);
 expect((await call("GET", "/resource-updates/missing/content")).status).toBe(404);
 const other = await (await call("GET", "/resource-updates/other")).json();
 expect(other.updates.welcomePage).toEqual([]);
});
