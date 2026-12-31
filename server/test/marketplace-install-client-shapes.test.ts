import { afterAll, beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { byRid, type Resource, resources, schemas } from "../lib/store";
import marketplaceInstall, {
	type BlockSetVersion,
	installationByRid,
	installationsOf,
	installBlockSet,
	registerBlockSetVersion,
} from "../services/marketplace-install";

const suffix = crypto.randomUUID().slice(0, 8);
const store = "ri.marketplace.main.marketplace.aipnow-reference-resources";
const briefingVersion = "notepad-customer-briefing-1";
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
const sourceRid = `ri.foundry.main.dataset.src-${suffix}`;

let owner: CurrentUser;
let outsider: CurrentUser;

const as = (user: { id: string; username: string }): CurrentUser => ({
	id: user.id,
	username: user.username,
	displayName: user.username,
	email: "",
	isAdmin: false,
});

const call = async (user: CurrentUser, path: string, method = "GET", payload?: unknown) => {
	const url = new URL(`http://localhost/marketplace/api/block-set-installation${path}`);
	const response = await userContext.run(user, () =>
		marketplaceInstall.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => payload }),
	);
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return { status: response.status, data: await response.json() };
};

const project = (createdBy: string) => {
	const stamp = new Date().toISOString();
	const resource: Resource = {
		rid: `ri.compass.main.folder.${crypto.randomUUID()}`,
		name: `shapes-${crypto.randomUUID().slice(0, 6)}`,
		type: "compass-project",
		parent: "ri.compass.main.folder.0",
		createdBy,
		createdAt: stamp,
		updatedAt: stamp,
	};
	resources.push(resource);
	state.roleGrants[resource.rid] = [
		{ role: "compass:manage", principal: { type: "USER", id: createdBy } },
		{ role: "compass:view", principal: { type: "USER", id: outsider.id } },
	];
	return resource.rid;
};

const version = (versionId: string): BlockSetVersion => ({
	versionId,
	inputs: {},
	blocks: [{ id: "orders", sourceRid, spec: { kind: "dataset", name: `orders-${versionId}`, schema: [{ name: "id", type: "STRING", nullable: true }] } }],
});

const installed = async () => {
	const projectRid = project(owner.id);
	const result = await userContext.run(owner, () => installBlockSet("shape-demo", "shape-1", projectRid, {}));
	if (!result.installationRid) throw new Error(JSON.stringify(result.error));
	const installation = installationByRid(result.installationRid);
	if (!installation) throw new Error("not installed");
	return { projectRid, installation, datasetRid: result.remaps[sourceRid] };
};

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	owner = as(await createUser({ username: `shape-owner-${suffix}`, isAdmin: false }));
	outsider = as(await createUser({ username: `shape-outsider-${suffix}`, isAdmin: false }));
	const organization = createOrganization(`shape-org-${suffix}`);
	setOrganizationMembers(organization.rid, [owner.id, outsider.id]);
	registerBlockSetVersion("shape-demo", version("shape-1"));
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

const target = (blockSetVersionId: string) => ({ targetVersion: { marketplaceRid: store, blockSetVersionId } });
const existingFolder = (folderRid: string) => ({ compass: { newProjectOrExistingFolder: { type: "existingFolder", existingFolder: { folderRid } } } });

test("installing into an existing folder uses that folder, and metadata says where it landed", async () => {
	const folderRid = project(owner.id);
	const request = { createNewInstallations: { draft: { targetState: target(briefingVersion), targetLocation: existingFolder(folderRid) } }, modifyExistingInstallations: {}, createProjects: {} };

	const refused = await call(outsider, "/install", "POST", request).then(({ status }) => status, (error) => error.name);
	expect(refused).not.toBe(200);
	expect(resources.some((item) => item.parent === folderRid)).toBe(false);

	const submitted = await call(owner, "/install", "POST", request);
	const { jobRid } = submitted.data.result.jobSubmitted;
	const installation = installationsOf("notepad-customer-briefing").find((item) => item.jobRid === jobRid);
	expect(installation?.projectRid).toBe(folderRid);
	expect(resources.some((item) => item.parent === folderRid && item.type === "notepad")).toBe(true);

	const metadata = await call(owner, `/metadata/${installation?.rid}`);
	expect(metadata.data.installLocation.compass).toMatchObject({ projectRid: folderRid, namespaceRid: "ri.compass.main.folder.0" });
});

test("an install request with one bad version installs nothing", async () => {
	const folderRid = project(owner.id);
	const before = installationsOf("notepad-customer-briefing").length;
	const response = await call(owner, "/install", "POST", {
		createNewInstallations: {
			good: { targetState: target(briefingVersion), targetLocation: existingFolder(folderRid) },
			bad: { targetState: target("missing"), targetLocation: existingFolder(folderRid) },
		},
	});
	expect(response.status).toBe(404);
	expect(installationsOf("notepad-customer-briefing")).toHaveLength(before);
	expect(resources.some((item) => item.parent === folderRid)).toBe(false);
});

test("modifying an existing installation moves it to the new job and refuses other users", async () => {
	const folderRid = project(owner.id);
	const first = await call(owner, "/install", "POST", { createNewInstallations: { draft: { targetState: target(briefingVersion), targetLocation: existingFolder(folderRid) } } });
	const installation = installationsOf("notepad-customer-briefing").find((item) => item.jobRid === first.data.result.jobSubmitted.jobRid);
	if (!installation) throw new Error("not installed");
	installation.versionId = "older";
	const request = { createNewInstallations: {}, modifyExistingInstallations: { [installation.rid]: { targetState: target(briefingVersion), targetLocation: {} } } };

	expect((await call(outsider, "/install", "POST", request)).status).toBe(404);
	expect(installation.versionId).toBe("older");
	const invalid = await call(outsider, "/validate-install-block-sets-request", "POST", request);
	expect(invalid.data.blockSetValidationErrors).toEqual([
		{
			blockSetReference: { type: "existingBlockSet", existingBlockSet: installation.rid },
			error: { type: "blockSetInstallationDoesNotExist", blockSetInstallationDoesNotExist: { blockSetInstallationRid: installation.rid } },
		},
	]);

	const updated = await call(owner, "/install", "POST", request);
	expect(updated.data.result.jobSubmitted.jobRid).toBe(installation.jobRid);
	expect(installation.versionId).toBe(briefingVersion);
});

test("validation answers with the error lists the client counts", async () => {
	const valid = await call(owner, "/validate-install-block-sets-request", "POST", { createNewInstallations: { draft: { targetState: target(briefingVersion) } } });
	expect(valid.data).toMatchObject({ blockSetValidationErrors: [], shapeValidationErrors: [], jobValidationErrors: [] });
	const invalid = await call(owner, "/validate-install-block-sets-request", "POST", { createNewInstallations: { draft: { targetState: target("missing") } } });
	expect(invalid.data.blockSetValidationErrors[0].blockSetReference).toEqual({ type: "newBlockSet", newBlockSet: "draft" });
	expect(invalid.data.shapeValidationErrors).toEqual([]);
});

test("job details list the installations with their shape statuses and failed jobs read as errors", async () => {
	const { installation, datasetRid } = await installed();
	const details = await call(owner, `/jobs/${installation.jobRid}/details`);
	expect(details.data.blockSetErrors).toEqual([]);
	const [entry] = details.data.associatedInstallations;
	expect(entry.rid).toBe(installation.rid);
	expect(entry.shapeStatuses.orders).toEqual({ type: "finished", finished: { resolvedShape: { type: "compassResource", compassResource: { rid: datasetRid } } } });
	expect((await call(outsider, `/jobs/${installation.jobRid}/details`)).status).toBe(404);

	installation.jobStatus = "failed";
	installation.versionId = "gone";
	const retried = await call(owner, `/jobs/${installation.jobRid}/retry/v2`, "POST", {});
	const failed = await call(owner, `/jobs/${retried.data.jobRid}`);
	expect(failed.data.status.type).toBe("error");
	await call(owner, `/cancel-jobs/${retried.data.jobRid}`, "POST");
	expect((await call(owner, `/jobs/${retried.data.jobRid}`)).data.status.type).toBe("error");
});

test("resolved shapes and entities carry inputs, outputs and groups", async () => {
	const { installation, datasetRid } = await installed();
	for (const path of [`/${installation.rid}/resolved-shapes`, `/resolved-entities/${installation.rid}`]) {
		const shapes = await call(owner, path);
		expect(shapes.data).toMatchObject({ resolvedInputs: {}, resolvedInputGroups: {} });
		expect(shapes.data.resolvedOutputs.orders.compassResource.rid).toBe(datasetRid);
		expect((await call(outsider, path)).data.resolvedOutputs).toEqual({});
	}
});

test("uninstalling with detachDelete keeps every output", async () => {
	const { projectRid, installation, datasetRid } = await installed();
	const uninstallMode = { type: "detachDelete", detachDelete: {} };
	const preview = await call(owner, `/${installation.rid}/uninstall/preview/v2`, "POST", { uninstallMode });
	expect(preview.data.outputShapePreviews.orders.resolvedOutputShape).toEqual({ type: "compassResource", compassResource: { rid: datasetRid } });
	expect(preview.data.resourcesToDelete).toEqual([]);

	expect((await call(outsider, `/${installation.rid}/uninstall`, "POST", { uninstallMode })).status).toBe(404);
	await call(owner, `/${installation.rid}/uninstall`, "POST", { uninstallMode, shouldDeleteCompassInstallLocation: false });
	expect(installationByRid(installation.rid)).toBeUndefined();
	expect(byRid(datasetRid)).toBeDefined();
	expect(byRid(projectRid)).toBeDefined();
});

test("permanent uninstall deletes the outputs and the install location only when it ends up empty", async () => {
	const { projectRid, installation, datasetRid } = await installed();
	const uninstallMode = { type: "permanentlyDelete", permanentlyDelete: {} };
	const stray = { ...(byRid(projectRid) as Resource), rid: `ri.compass.main.folder.${crypto.randomUUID()}`, name: "mine", type: "compass-folder" as const, parent: projectRid };
	resources.push(stray);

	const blocked = await call(owner, `/${installation.rid}/uninstall`, "POST", { uninstallMode, shouldDeleteCompassInstallLocation: true });
	expect(blocked.data).toEqual({
		type: "failure",
		failure: { errors: [], otherErrors: [{ type: "nonEmptyCompassInstallLocation", nonEmptyCompassInstallLocation: { childrenRids: [stray.rid] } }] },
	});
	expect(byRid(datasetRid)).toBeDefined();
	expect(installationByRid(installation.rid)).toBeDefined();

	resources.splice(resources.indexOf(stray), 1);
	const done = await call(owner, `/${installation.rid}/uninstall`, "POST", { uninstallMode, shouldDeleteCompassInstallLocation: true });
	expect(done.data.type).toBe("success");
	expect(byRid(datasetRid)).toBeUndefined();
	expect(schemas.some((item) => item.datasetRid === datasetRid)).toBe(false);
	expect(byRid(projectRid)).toBeUndefined();
});
