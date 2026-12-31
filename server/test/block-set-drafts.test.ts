import { afterAll, beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { resources, schemas } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const market = `ri.marketplace.main.local.drafts-${suffix}`;
const project = `ri.compass.main.folder.drafts-${suffix}`;
const dataset = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
const enforced = process.env.FOSSANTIR_ENFORCE_AUTHZ;
let owner: CurrentUser;
let outsider: CurrentUser;
let editor: CurrentUser;

const send = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost/marketplace/api${path}`);
	const binary = data instanceof Uint8Array;
	const req = new Request(url, {
		method,
		headers: { "content-type": binary ? "application/octet-stream" : "application/json" },
		body: binary ? data : data === undefined ? undefined : JSON.stringify(data),
	});
	const response = await userContext.run(user, () => dispatch(req, url, url.pathname));
	if (!response) throw new Error(`unhandled ${path}`);
	return response;
};
const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const response = await send(user, method, path, data);
	expect(response.status).toBe(200);
	return response.json();
};
const draft = (user: CurrentUser, input: Record<string, unknown> = {}) => call(user, "POST", `/block-sets/v2/${market}/version`, input);
const metadataOf = async (id: string) => (await call(owner, "GET", `/block-sets/v2/pending/version/${id}/metadata`)).metadata;
const finalize = (id: string, input = {}) => send(owner, "POST", `/block-sets/v2/pending/version/${id}/finalize`, input);
const names = async (product: string) => (await call(owner, "GET", `/block-sets/${market}/${product}/v2`)).versions.map((version: { versionName: string }) => version.versionName);

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	const make = async (name: string): Promise<CurrentUser> => {
		const user = await createUser({ username: `drafts-${name}-${suffix}`, isAdmin: false });
		return { id: user.id, username: user.username, displayName: user.username, email: "", isAdmin: false };
	};
	owner = await make("owner");
	outsider = await make("outsider");
	editor = await make("editor");
	setOrganizationMembers(createOrganization(`drafts-a-${suffix}`).rid, [owner.id, editor.id]);
	setOrganizationMembers(createOrganization(`drafts-b-${suffix}`).rid, [outsider.id]);
	const now = new Date().toISOString();
	resources.push(
		{ rid: project, name: `drafts-${suffix}`, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: owner.id, createdAt: now, updatedAt: now },
		{ rid: dataset, name: "Shipments", type: "dataset", parent: project, createdBy: owner.id, createdAt: now, updatedAt: now },
	);
	schemas.push({ datasetRid: dataset, branchId: "master", fields: [{ name: "shipment_id", type: "STRING", nullable: false }] });
	state.roleGrants[project] = [
		{ role: "compass:manage", principal: { type: "USER", id: owner.id } },
		{ role: "compass:edit", principal: { type: "USER", id: editor.id } },
	];
	await loadServices();
});

afterAll(() => {
	resources.splice(0, resources.length, ...resources.filter(({ rid }) => rid !== project && rid !== dataset));
	schemas.splice(0, schemas.length, ...schemas.filter(({ datasetRid }) => datasetRid !== dataset));
	delete state.roleGrants[project];
	if (enforced === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = enforced;
});

test("a new draft carries the metadata the draft editor reads", async () => {
	const { blockSetVersionId: id, blockSetId } = await draft(owner, { draftGroupRid: "group", isHotfix: true });
	expect(await metadataOf(id)).toMatchObject({ id: blockSetId, createdByUser: owner.id, draftGroupRid: "group", isHotfix: true, tagsV2: {}, typedTags: [], about: { fallbackTitle: "" }, generateApiNames: { enabled: false } });
	await call(owner, "PUT", `/block-sets/v3/pending/version/${id}/apis`, { type: "generate", generate: { inputOverrides: {} } });
	expect((await metadataOf(id)).generateApiNames).toEqual({ enabled: true });
	await call(owner, "PUT", `/block-sets/v3/pending/version/${id}/apis`, { type: "disable", disable: {} });
	expect((await metadataOf(id)).generateApiNames).toEqual({ enabled: false });
});

test("set updates store the value they carry", async () => {
	const about = { fallbackTitle: "Fleet", fallbackDescription: "", localizedTitle: {}, localizedDescription: {} };
	const { responses } = await call(owner, "POST", `/block-sets/v2/${market}/versions/bulk`, { requests: [{ metadata: { about: { type: "set", set: about } } }] });
	const id = responses[0].blockSetVersionId;
	expect((await metadataOf(id)).about).toEqual(about);
	await call(owner, "PUT", `/block-sets/v3/pending/version/${id}/metadata`, { about: { type: "set", set: { ...about, fallbackTitle: "Fleet two" } } });
	expect((await metadataOf(id)).about.fallbackTitle).toBe("Fleet two");
	expect((await finalize(id)).status).toBe(200);
	expect((await call(owner, "GET", `/block-sets/${market}/version/${id}`)).blockSet).toMatchObject({ versionId: id, version: "0.1.0", about: { fallbackTitle: "Fleet two" }, tagsV2: {} });
	expect((await call(outsider, "GET", `/installation-app-service/installable/v2/${market}/blockSet/version/${id}/metadata`)).about.fallbackTitle).toBe("Fleet two");
});

test("dataset outputs resolve to shapes for readers and to a permission error once access is revoked", async () => {
	const specs = { outputSpecs: [{ rid: dataset }], discoverySpecs: [] };
	const { blockSetVersionId: id } = await draft(owner);
	await call(owner, "PUT", `/block-sets/v2/pending/version/${id}/specs`, specs);
	const status = await call(owner, "GET", `/block-sets/v2/version/${id}/status`);
	expect(status.idle.outputSpecResults).toEqual([{ specsAndProvenance: [{ outputSpec: { rid: dataset }, provenance: [{ type: "explicit", explicit: {} }] }], result: { type: "success", success: {} } }]);
	const pending = (await call(owner, "GET", `/block-sets/pending/version/${id}/shapes`)).outputShapes;
	const [shapeId] = Object.keys(pending);
	expect(pending[shapeId].shapes[0].shape.tabularDatasource).toMatchObject({ about: { fallbackTitle: "Shipments" }, schema: { fieldSchemaList: [{ name: "shipment_id" }] } });
	expect(pending[shapeId].shapes[0].resolvedShape.tabularDatasource.datasourceLocator.dataset.rid).toBe(dataset);
	expect((await finalize(id)).status).toBe(200);
	const published = (await call(outsider, "GET", `/block-sets/${market}/version/${id}/shapes`)).outputShapes;
	expect(published[shapeId].shape.type).toBe("tabularDatasource");
	expect(JSON.stringify(published)).not.toContain(dataset);

	const { blockSetVersionId: foreign } = await draft(outsider);
	expect((await send(outsider, "PUT", `/block-sets/v2/pending/version/${foreign}/specs`, specs)).status).toBe(404);
	expect((await call(outsider, "GET", `/block-sets/v2/version/${foreign}/specs`)).outputSpecs).toEqual([]);

	const { blockSetVersionId: shared } = await draft(editor);
	await call(editor, "PUT", `/block-sets/v2/pending/version/${shared}/specs`, specs);
	expect((await call(editor, "GET", `/block-sets/v2/version/${shared}/status`)).idle.outputSpecResults[0].result.type).toBe("success");
	state.roleGrants[project] = state.roleGrants[project].filter((grant) => grant.principal.id !== editor.id);
	const refused = await call(editor, "GET", `/block-sets/v3/version/${shared}/status`);
	expect(refused.status.idle.outputSpecResults[0].result).toEqual({ type: "error", error: { errors: { type: "insufficientPermissions", insufficientPermissions: {} } } });
});

test("publishing bumps the starting version and refuses a taken one", async () => {
	const { blockSetVersionId: first, blockSetId: product } = await draft(owner);
	await call(owner, "PUT", `/block-sets/v2/pending/version/${first}/metadata`, { versionIncrement: "MAJOR" });
	expect((await finalize(first)).status).toBe(200);
	const { blockSetVersionId: second } = await draft(owner, { startingVersion: { startingVersion: first, shouldRefresh: true } });
	expect((await metadataOf(second)).startingVersionSemver).toEqual({ major: 1, minor: 0, patch: 0 });
	const taken = await finalize(second, { semverOverride: "1.0.0" });
	expect(taken.status).toBe(400);
	expect((await taken.json()).errors[0].error.type).toBe("semverConflict");
	expect((await call(owner, "GET", `/block-sets/v2/version/${second}/status`)).type).toBe("idle");
	await call(owner, "PUT", `/block-sets/v2/pending/version/${second}/metadata`, { versionIncrement: "PATCH" });
	expect((await finalize(second)).status).toBe(200);
	const { blockSetVersionId: third } = await draft(owner, { startingVersion: { startingVersion: second } });
	expect((await finalize(third, { semverOverride: { major: 3, minor: 2, patch: 1 } })).status).toBe(200);
	expect(await names(product)).toEqual(["1.0.0", "1.0.1", "3.2.1"]);
});

test("documentation returns attachment details and honours thumbnail removal", async () => {
	const { blockSetVersionId: id } = await draft(owner);
	const path = `/block-sets/${market}/version/${id}`;
	const upload = await call(owner, "POST", `${path}/attachments?filename=card.png&mimeType=image/png&isThumbnail=true`, Uint8Array.of(1, 2, 3));
	const freeForm = { type: "markdown", markdown: "Guide" };
	await call(owner, "PUT", `${path}/documentation`, { attachments: [upload.id, "unknown"], thumbnail: upload.id, removeThumbnail: false, freeForm, links: ["https://example.com"] });
	const saved = await call(owner, "GET", `${path}/documentation`);
	const { attachmentId, ...details } = upload;
	expect(attachmentId).toBe(upload.id);
	expect(saved).toEqual({ freeForm, links: ["https://example.com"], attachments: [details], thumbnail: details });
	const served = await send(owner, "GET", `${details.path.slice("/marketplace/api".length)}/use-cookie-auth`);
	expect(new Uint8Array(await served.arrayBuffer())).toEqual(Uint8Array.of(1, 2, 3));
	await call(owner, "PUT", `${path}/documentation`, { attachments: [], removeThumbnail: true, freeForm });
	expect(await call(owner, "GET", `${path}/documentation`)).toEqual({ freeForm, attachments: [] });
});

test("deprecation reaches the version tags and draft products stay hidden", async () => {
	const { blockSetVersionId: id, blockSetId: product } = await draft(owner);
	await call(owner, "PUT", `/block-sets/${product}/metadata`, { mavenProductId: "demo:fleet" });
	expect((await send(outsider, "GET", `/block-sets/${product}/metadata`)).status).toBe(404);
	expect((await finalize(id)).status).toBe(200);
	expect(await call(outsider, "GET", `/block-sets/${product}/metadata`)).toMatchObject({ mavenProductId: "demo:fleet" });
	const tags = async (version: string) => (await call(owner, "GET", `/block-sets/${market}/version/${version}`)).blockSet.tagsV2;
	const deprecated = await call(owner, "POST", `/block-sets/${product}/deprecate`);
	expect(await tags(deprecated.newBlockSetVersionId)).toEqual({ PRODUCT_STATUS: ["deprecated"] });
	const restored = await call(owner, "POST", `/block-sets/${product}/undeprecate`);
	expect(await tags(restored.newBlockSetVersionId)).toEqual({});
});
