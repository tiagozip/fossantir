import { expect, test } from "bun:test";
import hubble from "../services/hubble";

const call = async (path: string, value: unknown) => {
	const url = new URL(`http://localhost/hubble-server/api${path}`);
	const response = await hubble.handle({ url, path: url.pathname, method: "POST", req: new Request(url, { method: "POST" }), body: async () => value });
	if (!response) throw new Error(`unhandled ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};

test("recent stashes filter by saved workbook and drop removed entries", async () => {
	const workbookRid = `ri.fusion.main.document.${crypto.randomUUID()}`;
	const otherRid = `ri.fusion.main.document.${crypto.randomUUID()}`;
	const saved = await call("/insight/workbook-stash/save", { tabs: [{ name: "first" }], metadata: { name: "recent", workbookRid }, context: { branch: { type: "main", main: {} } }, workbookRid });
	const recent = await call("/insight/workbook-stash/recents/by-workbook", { workbookRids: [workbookRid, otherRid] });
	expect(recent[workbookRid].map((entry: { locator: string }) => entry.locator)).toContain(saved.locator);
	expect(recent[otherRid]).toEqual([]);
	await call("/insight/workbook-stash/recents/by-workbook/drop", { workbookRids: [workbookRid] });
	expect((await call("/insight/workbook-stash/recents/by-workbook", { workbookRids: [workbookRid] }))[workbookRid]).toEqual([]);
});
