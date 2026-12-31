import { beforeAll, expect, test } from "bun:test";
import { state } from "../lib/compass-state";
import { resources } from "../lib/store";
import { loadServices } from "../router";
import { call, newUser } from "./sec-svc-21-helpers";

const suffix = crypto.randomUUID().slice(0, 8);
const project = `ri.compass.main.folder.sec21-ingest-${suffix}`;

beforeAll(async () => {
	await loadServices();
	const stamp = new Date().toISOString();
	resources.push({
		rid: project,
		name: `sec21-ingest-${suffix}`,
		type: "compass-project",
		parent: "ri.compass.main.folder.0",
		createdBy: "seed",
		createdAt: stamp,
		updatedAt: stamp,
	});
});

test("a project viewer cannot ingest a dataset into the project", async () => {
	const owner = await newUser("sec21-ingest-owner");
	const viewer = await newUser("sec21-ingest-viewer");
	state.roleGrants[project] = [
		{ role: "compass:manage", principal: { type: "USER", id: owner.id } },
		{ role: "compass:view", principal: { type: "USER", id: viewer.id } },
	];
	const request = (name: string) => ({ name, parentRid: project, format: "csv", content: "a,b\n1,2\n" });

	const denied = await call(viewer, "POST", "/fossantir/api/ingest/datasets", request("planted"));
	expect(denied.status).toBe(403);
	expect(resources.some((r) => r.parent === project && r.name === "planted")).toBe(false);

	const allowed = await call(owner, "POST", "/fossantir/api/ingest/datasets", request("legit"));
	expect(allowed.status).toBe(201);
	expect(resources.some((r) => r.parent === project && r.name === "legit")).toBe(true);
});
