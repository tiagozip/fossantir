import { afterAll, beforeAll, expect, test } from "bun:test";
import { state } from "../lib/compass-state";
import type { CurrentUser } from "../lib/current-user";
import { resources } from "../lib/store";
import { loadServices } from "../router";
import { call, newUser } from "./sec-svc-21-helpers";

const suffix = crypto.randomUUID().slice(0, 8);
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
const base = "/models/api/model";
let owner: CurrentUser;
let stranger: CurrentUser;

const createModel = async (user: CurrentUser, name: string) => {
	const at = new Date().toISOString();
	const project = `ri.compass.main.folder.${name}-${suffix}`;
	resources.push({ rid: project, name: project, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: user.id, createdAt: at, updatedAt: at });
	state.roleGrants[project] = [{ role: "compass:manage", principal: { type: "USER", id: user.id } }];
	const response = await call(user, "POST", `${base}/v2`, { type: "byParentRidName", byParentRidName: { name, parentRid: project } });
	expect(response.status).toBe(200);
	return (await response.json()).modelRid as string;
};

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	await loadServices();
	owner = await newUser("model-owner");
	stranger = await newUser("model-stranger");
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

test("a version rid does not expose a model the caller cannot read", async () => {
	const modelRid = await createModel(owner, "private-model");
	const created = await call(owner, "POST", `${base}/${modelRid}/versions`, { branch: "master", artifactFile: "secret weights", environment: { packages: ["secret-package"] } });
	const { rid } = await created.json();
	const batch = { modelVersionRids: [rid] };
	expect((await (await call(owner, "POST", `${base}/versions/batch`, batch)).json()).modelVersions[rid].rid).toBe(rid);
	expect((await (await call(stranger, "POST", `${base}/versions/batch`, batch)).json()).modelVersions).toEqual({});
	for (const [method, path] of [
		["GET", `versions/${rid}/environment`],
		["GET", `${rid}/mice-compatible`],
		["GET", `${rid}/mice-compatibility`],
		["GET", `${rid}/mice-build-status`],
		["PUT", `${rid}/usage`],
	]) {
		const data = method === "PUT" ? {} : undefined;
		expect((await call(owner, method, `${base}/${path}`, data)).status).toBe(200);
		expect((await call(stranger, method, `${base}/${path}`, data)).status).toBe(403);
	}
});

test("promoting or referencing a version requires reading its model", async () => {
	const source = await createModel(owner, "source-model");
	const target = await createModel(stranger, "target-model");
	const { rid } = await (await call(owner, "POST", `${base}/${source}/versions`, { artifactFile: "secret weights" })).json();
	expect((await call(stranger, "POST", `${base}/promote/${rid}/model/${target}/branch/master`, {})).status).toBe(403);
	expect((await call(stranger, "POST", `${base}/${target}/versionFromReference`, { referenceVersionRid: rid })).status).toBe(403);
	expect((await (await call(stranger, "GET", `${base}/${target}/versions`)).json()).modelVersions).toEqual([]);
	expect((await call(owner, "POST", `${base}/promote/${rid}/model/${source}/branch/release`, {})).status).toBe(200);
});

test("only its creator changes a model that has no Compass resource", async () => {
	const { rid } = await (await call(owner, "POST", base, { name: `loose-${suffix}` })).json();
	expect((await call(stranger, "POST", `${base}/${rid}/source`, { type: "manual" })).status).toBe(403);
	expect((await call(stranger, "POST", `${base}/${rid}/versions`, {})).status).toBe(403);
	expect((await call(stranger, "DELETE", `${base}/${rid}`)).status).toBe(403);
	expect((await (await call(owner, "GET", `${base}/${rid}`)).json()).source).toBeNull();
	expect((await call(owner, "POST", `${base}/${rid}/versions`, {})).status).toBe(200);
	expect((await call(owner, "DELETE", `${base}/${rid}`)).status).toBe(204);
});
