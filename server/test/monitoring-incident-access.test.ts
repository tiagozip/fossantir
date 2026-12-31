import { beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import type { CurrentUser } from "../lib/current-user";
import { type Resource, resources } from "../lib/store";
import { loadServices } from "../router";
import { requestAs } from "./helpers/two-tenants";

const base = "/data-health/api/monitoring/incidents";
let owner: CurrentUser;
let viewer: CurrentUser;
const project = `ri.compass.main.folder.${crypto.randomUUID()}`;

const register = (rid: string, type: string, parent: string) => {
	const at = new Date().toISOString();
	resources.push({
		rid,
		name: rid,
		type: type as Resource["type"],
		parent,
		createdBy: owner.id,
		createdAt: at,
		updatedAt: at,
	});
};

const account = async (name: string): Promise<CurrentUser> => {
	const username = `${name}-${crypto.randomUUID().slice(0, 8)}`;
	const { id } = await createUser({ username, isAdmin: false });
	return { id, username, displayName: username, email: "", isAdmin: false };
};

beforeAll(async () => {
	await loadServices();
	owner = await account("incident-owner");
	viewer = await account("incident-viewer");
	register(project, "compass-project", "ri.compass.main.folder.0");
	state.roleGrants[project] = [
		{ role: "compass:manage", principal: { type: "USER", id: owner.id } },
		{ role: "compass:view", principal: { type: "USER", id: viewer.id } },
	];
});

const open = async (affectedHealthChecks: string[] = []) => {
	const view = `ri.object-sentinel.main.monitoring-view.${crypto.randomUUID()}`;
	register(view, "monitoring-view", project);
	const opened = await requestAs(
		owner,
		"POST",
		`${base}/monitoring-view/${view}/open-incident`,
		{ title: "Late feed", affectedHealthChecks },
	);
	expect(opened.status).toBe(200);
	return { view, rid: opened.body.rid as string };
};

test("a user who can only view the monitoring view cannot change its incidents", async () => {
	const { view, rid } = await open();
	for (const [method, path, data] of [
		["PUT", `${base}/${rid}`, { title: "taken over" }],
		["PUT", `${base}/${rid}/close`, undefined],
		["PUT", `${base}/${rid}/reopen`, undefined],
		["DELETE", `${base}/${rid}`, undefined],
	] as const)
		expect((await requestAs(viewer, method, path, data)).status).toBe(403);
	const { body } = await requestAs(
		owner,
		"POST",
		`${base}/monitoring-view/${view}/search`,
		{},
	);
	expect(body.values).toMatchObject([
		{ rid, title: "Late feed", closedAt: null },
	]);
	expect((await requestAs(owner, "DELETE", `${base}/${rid}`)).status).toBe(204);
});

test("removing a health check wins when the client lists it as added too", async () => {
	const { rid } = await open(["check-a", "check-b"]);
	const updated = await requestAs(owner, "PUT", `${base}/${rid}`, {
		affectedHealthChecksToAdd: ["check-a"],
		affectedHealthChecksToRemove: ["check-a"],
	});
	expect(updated.body.affectedHealthChecks).toEqual(["check-b"]);
});
