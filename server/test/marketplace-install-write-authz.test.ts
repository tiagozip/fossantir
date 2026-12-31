import { afterAll, beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { type Resource, resources } from "../lib/store";
import { dispatch, loadServices } from "../router";
import { registerBlockSetVersion } from "../services/marketplace-install";

const suffix = crypto.randomUUID().slice(0, 8);
const projectRid = `ri.compass.main.folder.mw-${suffix}`;
const productId = `mw-product-${suffix}`;
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;

let owner: CurrentUser;
let viewer: CurrentUser;

const as = (user: { id: string; username: string }): CurrentUser => ({
	id: user.id,
	username: user.username,
	displayName: user.username,
	email: "",
	isAdmin: false,
});

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers: data === undefined ? {} : { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	const response = await userContext.run(
		user,
		async () => (await dispatch(req, url, url.pathname)) ?? new Response("{}", { status: 404 }),
	);
	return { status: response.status, data: await response.json() };
};

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	const a = await createUser({ username: `mw-owner-${suffix}` });
	const v = await createUser({ username: `mw-viewer-${suffix}` });
	owner = as(a);
	viewer = as(v);
	const organization = createOrganization(`mw-org-${suffix}`);
	setOrganizationMembers(organization.rid, [a.id, v.id]);
	const stamp = new Date().toISOString();
	resources.push({
		rid: projectRid,
		name: `mw-${suffix}`,
		type: "compass-project",
		parent: "ri.compass.main.folder.0",
		createdBy: a.id,
		createdAt: stamp,
		updatedAt: stamp,
	} as Resource);
	state.roleGrants[projectRid] = [
		{ role: "compass:manage", principal: { type: "USER", id: a.id } },
		{ role: "compass:view", principal: { type: "USER", id: v.id } },
	];
	registerBlockSetVersion(productId, {
		versionId: "v1",
		inputs: {},
		blocks: [{ id: "folder", spec: { kind: "folder", name: `mw-out-${suffix}` } }],
	});
	await loadServices();
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

test("a view-only user cannot install a block set into the project", async () => {
	const refused = await call(viewer, "POST", "/marketplace/api/block-set-installation/engine/install", {
		productId,
		versionId: "v1",
		projectRid,
	});
	expect(refused.status).toBe(403);
	expect(resources.some((item) => item.parent === projectRid)).toBe(false);
});

test("a user who can write the project still installs and upgrades", async () => {
	const installed = await call(owner, "POST", "/marketplace/api/block-set-installation/engine/install", {
		productId,
		versionId: "v1",
		projectRid,
	});
	expect(installed.status).toBe(200);
	expect(installed.data.ok).toBe(true);
	expect(resources.some((item) => item.parent === projectRid && item.name === `mw-out-${suffix}`)).toBe(true);
	const installationRid = installed.data.installationRid as string;

	registerBlockSetVersion(productId, {
		versionId: "v2",
		inputs: {},
		blocks: [
			{ id: "folder", spec: { kind: "folder", name: `mw-out-${suffix}` } },
			{ id: "second", spec: { kind: "folder", name: `mw-second-${suffix}` } },
		],
	});
	const stolen = await call(viewer, "POST", `/marketplace/api/block-set-installation/${installationRid}/engine/upgrade`, {
		versionId: "v2",
	});
	expect(stolen.status).not.toBe(200);
	expect(resources.some((item) => item.name === `mw-second-${suffix}`)).toBe(false);

	const upgraded = await call(owner, "POST", `/marketplace/api/block-set-installation/${installationRid}/engine/upgrade`, {
		versionId: "v2",
	});
	expect(upgraded.status).toBe(200);
	expect(resources.some((item) => item.name === `mw-second-${suffix}`)).toBe(true);
	await call(owner, "POST", `/marketplace/api/block-set-installation/${installationRid}/uninstall`, {});
});
