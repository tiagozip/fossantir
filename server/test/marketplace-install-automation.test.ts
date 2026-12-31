import { expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";

await loadServices();

const run = async (method: string, path: string, body?: any) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		body: body ? JSON.stringify(body) : undefined,
	});
	const res = await dispatch(req, url, url.pathname);
	return res as Response | undefined;
};

test("marketplace block-set-installation resolves shapes", async () => {
	const res1 = await run("GET", "/marketplace/api/block-set-installation/rid.example/resolved-shapes");
	expect(res1).toBeDefined();
	expect(res1?.status).toBe(200);
	expect(await res1?.json()).toEqual({ resolvedInputs: {}, resolvedOutputs: {}, resolvedInputGroups: {}, detached: [] });
});

test("automation settings are shared by the marketplace and legacy routes", async () => {
	const rid = `ri.marketplace.main.installation.${crypto.randomUUID()}`;
	const route = `/marketplace/api/automation/settings/block-set-installations/${rid}`;
	const before = await run("GET", route);
	expect(before?.status).toBe(200);
	expect(await before?.json()).toEqual({ settings: { isAutoUpgradeEnabled: false } });
	const settings = { isAutoUpgradeEnabled: true };
	const written = await run("PUT", route, { settings });
	expect(written?.status).toBe(200);
	const legacy = await run("GET", `/automation/api/settings/block-set-installations/${rid}`);
	expect(await legacy?.json()).toEqual(settings);
	expect(await (await run("GET", route))?.json()).toEqual({ settings });
	const other = await run("GET", `/marketplace/api/automation/settings/block-set-installations/${rid}-other`);
	expect(await other?.json()).toEqual({ settings: { isAutoUpgradeEnabled: false } });
	expect((await run("PUT", route, { settings: [] }))?.status).toBe(400);
	expect(await (await run("GET", route))?.json()).toEqual({ settings });
});
