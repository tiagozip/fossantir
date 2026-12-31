import { expect, test } from "bun:test";
import { kvSet } from "../db";
import { enrollmentRid } from "../lib/workspace-settings-store";
import aiFde from "../services/ai-fde";
import controlPanel from "../services/control-panel";

const read = async (service = aiFde) => {
	const url = new URL(`http://localhost${service.prefix}/control-panel/edge-settings`);
	const response = await service.handle({ req: new Request(url), url, path: url.pathname, method: "GET", body: async () => ({}) });
	if (!response) throw new Error("unhandled");
	expect(response.status).toBe(200);
	return response.json();
};

test("edge settings read enrollment configuration from postgres", async () => {
	await kvSet("edge-control-panel", enrollmentRid, { edgeModeEnabled: true });
	expect((await read()).edgeModeEnabled).toBe(true);
	expect((await read(controlPanel)).edgeModeEnabled).toBe(true);
	await kvSet("edge-control-panel", enrollmentRid, { edgeModeEnabled: false });
	expect((await read()).edgeModeEnabled).toBe(false);
});
