import { expect, test } from "bun:test";
import service from "../services/library-builder";

const call = async (method: string, path: string, input: unknown = {}) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const result = await service.handle({ url, path: url.pathname, method, req: new Request(url), body: async () => input });
	if (!result) throw new Error(`unhandled ${method} ${path}`);
	return result;
};
const read = async (method: string, path: string, input: unknown = {}) => {
	const response = await call(method, path, input);
	expect(response.status).toBe(200);
	return response.json();
};

test("library sandboxes, revisions, reset, merge, heartbeats and settings persist", async () => {
	const created = await read("POST", "/library-builder/v1/create", { name: "Library", parentFolder: "folder" });
	const rid = created.libraryDetails.rid;
	const main = created.initialSandbox;
	expect((await read("GET", `/library-builder/v1/${rid}`)).name).toBe("Library");
	expect((await read("POST", "/library-builder/v1/get/by-rids", { rids: [rid, "missing"] })).libraries).toHaveLength(1);
	const branch = (await read("POST", `/library-builder/v1/${rid}/sandboxes/create`, { name: "feature", fromSandbox: main.id })).sandbox;
	expect((await read("GET", `/library-builder/v1/${rid}/sandboxes/get/all`)).sandboxes).toHaveLength(2);
	expect((await read("PUT", "/library-builder/v1/sandboxes/get-with-snapshot", { libraryRid: rid, sandboxId: branch.id })).version.versionId).toBe(main.version);
	expect((await read("PUT", `/library-builder/v1/${rid}/sandboxes-with-sandboxes`, { sandboxIds: [branch.id] })).sandboxes).toHaveLength(1);
	const first = await read("POST", `/library-builder/v1/${rid}/sandboxes/${branch.id}/push`, { currentVersionId: branch.version, librarySnapshot: { expressions: ["first"], transforms: [], arguments: {} }, message: "first" });
	expect(first.snapshot.expressions).toEqual(["first"]);
	expect((await call("POST", `/library-builder/v1/${rid}/sandboxes/${branch.id}/push`, { currentVersionId: branch.version, librarySnapshot: {} })).status).toBe(409);
	expect((await read("GET", `/library-builder/v1/${rid}/versions/${first.version.versionId}`)).snapshot.expressions).toEqual(["first"]);
	const history = await read("GET", `/library-builder/v1/${rid}/versions/history?limit=1`);
	expect(history.versions).toHaveLength(1);
	expect(history.versions[0].versionId).toBe(first.version.versionId);
	expect((await read("GET", `/library-builder/v1/${rid}/versions/history?versionId=${branch.version}&limit=1`)).versions[0].versionId).toBe(branch.version);
	const fast = await read("POST", `/library-builder/v1/${rid}/sandboxes/${main.id}/fast-forward`, { currentVersionId: main.version, versionToFastForwardTo: first.version.versionId });
	expect(fast.sandbox.version).toBe(first.version.versionId);
	const reset = await read("POST", `/library-builder/v1/${rid}/sandboxes/${branch.id}/hard-reset`, { currentVersionId: first.version.versionId, versionToResetTo: branch.version });
	expect(reset.sandbox.version).toBe(branch.version);
	const local = await read("POST", `/library-builder/v1/${rid}/sandboxes/${branch.id}/push`, { currentVersionId: branch.version, librarySnapshot: { expressions: [], transforms: ["local"], arguments: {} } });
	const rebased = await read("POST", `/library-builder/v1/${rid}/sandboxes/${branch.id}/rebase`, { currentVersionId: local.version.versionId, versionToRebaseOnto: first.version.versionId });
	expect(rebased.snapshot).toEqual({ expressions: ["first"], transforms: ["local"], arguments: {} });
	const allVersions = await read("GET", `/library-builder/v1/${rid}/versions/history`);
	expect(allVersions.versions.map((version: { versionId: string }) => version.versionId)).toEqual([
		rebased.version.versionId,
		local.version.versionId,
		first.version.versionId,
		main.version,
	]);
	await read("POST", `/library-builder/v1/${rid}/sandboxes/${branch.id}/session/session-1/session-heartbeat`, "EDITING");
	await read("POST", `/library-builder/v1/${rid}/sandboxes/${branch.id}/session/session-2/session-heartbeat`, "VIEWING");
	const heartbeats = (await read("GET", `/library-builder/v1/${rid}/sandboxes/${branch.id}/heartbeats/session-heartbeats`)).heartbeats;
	expect(heartbeats.map((heartbeat: { heartbeatType: string }) => heartbeat.heartbeatType)).toEqual(["EDITING", "VIEWING"]);
	expect((await read("GET", `/library-builder/v1/${rid}/sandboxes/${main.id}/heartbeats/session-heartbeats`)).heartbeats).toEqual([]);
	const settings = await read("GET", `/library-builder/v1/${rid}/settings`);
	await read("POST", `/library-builder/v1/${rid}/settings`, { expectedCurrentVersion: settings.latestVersion, newSettings: { protectedSandboxes: [branch.id] } });
	expect((await read("GET", `/library-builder/v1/${rid}/settings`)).settings.protectedSandboxes).toEqual([branch.id]);
	expect((await call("POST", `/library-builder/v1/${rid}/settings`, { expectedCurrentVersion: settings.latestVersion, newSettings: {} })).status).toBe(409);
	await read("POST", `/library-builder/v1/${rid}/sandboxes/archive`, { sandboxesToArchive: [branch.id] });
	expect((await read("GET", `/library-builder/v1/${rid}/sandboxes/get/all`)).sandboxes.find((sandbox: { id: string }) => sandbox.id === branch.id).isArchived).toBe(true);
});

test("a protected sandbox refuses fast-forward, rebase and hard reset until it is unprotected", async () => {
	const created = await read("POST", "/library-builder/v1/create", { name: "Protected library", parentFolder: "folder" });
	const base = `/library-builder/v1/${created.libraryDetails.rid}`;
	const main = created.initialSandbox;
	const branch = (await read("POST", `${base}/sandboxes/create`, { name: "feature", fromSandbox: main.id })).sandbox;
	const pushed = await read("POST", `${base}/sandboxes/${branch.id}/push`, { currentVersionId: branch.version, librarySnapshot: { expressions: ["next"], transforms: [], arguments: {} } });
	const next = pushed.version.versionId;
	const moves = [
		["fast-forward", { currentVersionId: main.version, versionToFastForwardTo: next }],
		["rebase", { currentVersionId: main.version, versionToRebaseOnto: next }],
		["hard-reset", { currentVersionId: main.version, versionToResetTo: next }],
	] as const;
	const mainVersion = async () =>
		(await read("GET", `${base}/sandboxes/get/all`)).sandboxes.find((sandbox: { id: string }) => sandbox.id === main.id).version;
	await read("POST", `${base}/settings`, { newSettings: { protectedSandboxes: [main.id] } });
	for (const [action, input] of moves) {
		const refused = await call("POST", `${base}/sandboxes/${main.id}/${action}`, input);
		expect(refused.status).toBe(409);
		expect((await refused.json()).errorName).toBe("PipelineBuilder:SandboxIsProtected");
		expect(await mainVersion()).toBe(main.version);
	}
	expect((await read("GET", `${base}/versions/history`)).versions).toHaveLength(2);
	await read("POST", `${base}/sandboxes/${branch.id}/hard-reset`, { currentVersionId: next, versionToResetTo: main.version });
	await read("POST", `${base}/settings`, { newSettings: { protectedSandboxes: [] } });
	for (const [action, input] of moves) {
		const moved = await read("POST", `${base}/sandboxes/${main.id}/${action}`, input);
		expect(moved.sandbox.version).not.toBe(main.version);
		await read("POST", `${base}/sandboxes/${main.id}/hard-reset`, { currentVersionId: moved.sandbox.version, versionToResetTo: main.version });
	}
});
