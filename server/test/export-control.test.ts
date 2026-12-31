import { beforeAll, expect, test } from "bun:test";
import { kvGet, kvSet } from "../db";
import { currentUser } from "../lib/current-user";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

beforeAll(async () => { await loadServices(); });

const call = async (method: string, path: string, input?: unknown) => {
	const url = new URL(`/magritte-coordinator/api${path}`, "http://localhost");
	const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: input === undefined ? undefined : JSON.stringify(input) });
	const response = await dispatch(req, url, url.pathname);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};

test("export state and marking allowlist control resource export decisions", async () => {
	const sourceRid = await call("POST", "/source-store/source/v3", { name: "export", source: { type: "local-files" } });
	const resourceRid = `ri.compass.main.folder.${crypto.randomUUID()}`;
	resources.push({ rid: resourceRid, name: "Marked", type: "compass-folder", parent: null, markings: ["restricted"], createdBy: "admin", createdAt: "now", updatedAt: "now" });
	const previousMarkings = await kvGet<{ markings?: unknown[] }>("multipass-markings", "state");
	await kvSet("multipass-markings", "state", { ...previousMarkings, markings: [...(previousMarkings?.markings ?? []), { id: "restricted", categoryId: "export-test", isDeleted: false, access: [currentUser().id] }] });
	const decision = () => call("POST", "/export-control/can-export-markings", { sourceRid, gatekeeperResource: resourceRid });
	try {
		expect((await decision()).canExport).toBe(false);
		const hidden = await call("POST", "/export-control/create-hidden-resource", { sourceRid });
		expect(hidden).toMatch(/^ri\.magritte\.main\.export\./);
		expect(await call("POST", "/export-control/create-hidden-resource", { sourceRid })).toBe(hidden);
		const concurrentHidden = await Promise.all(Array.from({ length: 4 }, () => call("POST", "/export-control/create-hidden-resource", { sourceRid })));
		expect(new Set(concurrentHidden)).toEqual(new Set([hidden]));
		expect(await kvGet("export-control", `hidden:${sourceRid}`)).toEqual({ rid: hidden, sourceRid });
		expect((await call("POST", `/export-control/state/${sourceRid}`, { isEnabled: true })).isEnabled).toBe(true);
		await Promise.all([
			call("POST", `/export-control/markings/${sourceRid}`, { markingIds: ["restricted", "restricted"] }),
			call("POST", `/export-control/markings/${sourceRid}`, { markingIds: ["independent"] }),
		]);
		const concurrentState = await call("GET", `/export-control/state/${sourceRid}`);
		expect(new Set(concurrentState.markingsAllowedForExport.map(({ id }: { id: string }) => id))).toEqual(new Set(["restricted", "independent"]));
		expect(concurrentState.markingsAllowedForExport).toHaveLength(2);
		await call("DELETE", `/export-control/markings/${sourceRid}`, { markingIds: ["independent"] });
		expect((await decision()).canExport).toBe(true);
		const stored = await call("GET", `/export-control/state/${sourceRid}`);
		expect((await call("POST", "/export-control/export-control/state/bulk", { sourceRids: [] })).exportStates).toEqual({});
		expect(stored.markingsAllowedForExport).toEqual([{ id: "restricted" }]);
		expect((await call("POST", "/export-control/export-control/state/bulk", { sourceRids: [sourceRid] })).exportStates).toEqual({ [sourceRid]: stored });
		expect((await call("DELETE", `/export-control/markings/${sourceRid}`, { markingIds: ["restricted"] })).markingsAllowedForExport).toEqual([]);
		expect((await decision()).canExport).toBe(false);
		await call("POST", `/export-control/v2/markings/${sourceRid}`, { markingIds: ["restricted", "another"] });
		expect((await decision()).canExport).toBe(true);
		await call("POST", `/export-control/v2/markings/${sourceRid}`, { markingIds: ["another"] });
		expect((await call("GET", `/export-control/state/${sourceRid}`)).markingsAllowedForExport).toEqual([{ id: "another" }]);
		expect((await decision()).canExport).toBe(false);
		await call("POST", `/export-control/state/${sourceRid}`, { isEnabled: true, isEnabledWithoutMarkingsValidation: true });
		expect((await decision()).canExport).toBe(true);
		await call("POST", `/export-control/state/${sourceRid}`, { isEnabled: false });
		expect((await decision()).canExport).toBe(false);
		expect(await kvGet("export-control", sourceRid)).toEqual({ isEnabled: false, isEnabledWithoutMarkingsValidation: true, markingsAllowedForExport: ["another"] });
	} finally {
		await kvSet("multipass-markings", "state", previousMarkings ?? {});
		const index = resources.findIndex((resource) => resource.rid === resourceRid);
		resources.splice(index, 1);
		await call("DELETE", `/sources/${sourceRid}`);
	}
});
