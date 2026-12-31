import { expect, test } from "bun:test";
import { kvGet, kvSet, pg } from "../db";
import { asCurrent, createUser, deleteUser } from "../lib/accounts";
import { currentUser, userContext } from "../lib/current-user";
import agentEngine from "../services/agent-engine";
import aiFde from "../services/ai-fde";

const call = async (method: string, path: string, value: unknown = {}) => {
	const engine = path.startsWith("/agent-engine/");
	const url = new URL(`http://localhost${path.startsWith("/ai-fde/api/") || engine ? path : `/ai-fde/api${path}`}`);
	const response = await (engine ? agentEngine : aiFde).handle({
		req: new Request(url, { method }), url, path: url.pathname, method, body: async () => value,
	});
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};
const ok = async (method: string, path: string, value: unknown = {}) => {
	const response = await call(method, path, value);
	expect(response.status).toBe(200);
	return response.json();
};
const definitionId = `template-${crypto.randomUUID()}`;

const create = (path = "/ai-fde/api/createStencil", title = "First deck") => ok("POST", path, { title, definitionId, slides: [{ text: "original" }] });

test("stencil lifecycle persists versions, immutable copies and reviews", async () => {
	const stencil = await create();
	const id = stencil.id;
	const lookup = { stencilRid: id };
	const [row] = await pg`select document from stencils where rid = ${id}`;
	expect(row.document.slides).toEqual([{ text: "original" }]);
	const createdV2 = await ok("POST", "/ai-fde/api/createStencilV2", { createStencilRequest: { title: "Prepopulated", definitionId, deployNumber: 4 }, prepopulateValue: { prepopulateSlides: [{ text: "from workshop" }] } });
	expect(createdV2.slides).toEqual([{ text: "from workshop" }]);
	expect(createdV2.deployNumber).toBe(4);
	for (const [method, path] of [["POST", "/ai-fde/api/loadDecoratedStencil"], ["PUT", "/ai-fde/api/loadDecoratedStencilV2"]]) {
		const loaded = await ok(method, path, lookup);
		expect(loaded.stencil.title).toBe("First deck");
		expect(loaded.stencil.slides).toEqual([{ text: "original" }]);
	}
	const definitions = await ok("GET", "/agent-engine/api/definitions");
	expect(definitions.definitions).toContainEqual({ id: definitionId });
	const promoted = await ok("PUT", "/ai-fde/api/promoteStencil", { ...lookup, currentVersion: 1, slides: [{ text: "promoted" }], title: "Second deck" });
	expect(promoted.version).toBe(2);
	expect(promoted.state).toBe("PROMOTED");
	expect((await call("PUT", "/promoteStencil", { ...lookup, currentVersion: 1 })).status).toBe(409);
	const versions = await ok("PUT", "/ai-fde/api/checkVersionsForRevertibility", { ...lookup, versions: [1, 2, 999] });
	expect(versions.versions).toEqual({ "1": true, "2": false, "999": false });
	const reverted = await ok("POST", "/ai-fde/api/revertStencil", { ...lookup, version: 1 });
	expect(reverted.title).toBe("First deck");
	expect(reverted.slides).toEqual([{ text: "original" }]);
	expect(reverted.version).toBe(3);
	const unbroken = await ok("PUT", "/ai-fde/api/unbreakStencil", lookup);
	expect(unbroken.state).toBe("DRAFT");
	expect(unbroken.version).toBe(4);
	const reviewer = currentUser().id;
	const assigned = await ok("POST", "/ai-fde/api/addReviewer", { ...lookup, userId: reviewer, role: "EDITOR" });
	expect(assigned.reviewers).toContainEqual({ userId: reviewer, role: "EDITOR", status: "ASSIGNED" });
	const bulk = await ok("POST", "/ai-fde/api/bulkAssignReviewers", { ...lookup, reviewers: [{ userId: "second-reviewer", role: "APPROVER" }] });
	expect(bulk.reviewers).toHaveLength(2);
	const roles = await ok("GET", "/ai-fde/api/reviewRoles");
	expect(roles.reviewRoles).toContain("EDITOR");
	expect(roles.reviewRoles).toContain("APPROVER");
	const removed = await ok("POST", "/ai-fde/api/removeReviewer", { ...lookup, userId: "second-reviewer" });
	expect(removed.reviewers).toHaveLength(1);
	const loadedAssignments = await ok("PUT", "/ai-fde/api/loadDecoratedStencilV2", lookup);
	expect(loadedAssignments.reviewerStatuses).toEqual([{ userId: reviewer, role: "EDITOR", status: "ASSIGNED" }]);
	const requested = await ok("POST", "/ai-fde/api/requestReview", lookup);
	expect(requested.reviewRequested).toBe(true);
	expect(requested.reviewers[0].status).toBe("PENDING");
	const statuses = await ok("GET", `/getReviewerStatuses/${id}`);
	expect(statuses.reviewerStatuses[0].status).toBe("PENDING");
	expect((await call("POST", "/publishStencil", lookup)).status).toBe(409);
	const reviewed = await ok("POST", "/ai-fde/api/submitReview", { ...lookup, status: "APPROVED", comment: "ready" });
	expect(reviewed.reviewers[0].status).toBe("APPROVED");
	const reviews = await ok("PUT", "/ai-fde/api/retrieveReviews", { ...lookup, version: 4 });
	expect(reviews.reviews).toHaveLength(1);
	expect(reviews.reviews[0].comment).toBe("ready");
	expect((await ok("PUT", "/retrieveReviews", { ...lookup, version: 1 })).reviews).toEqual([]);
	const published = await ok("POST", "/ai-fde/api/publishStencil", lookup);
	expect(published.state).toBe("PUBLISHED");
	expect(published.version).toBe(5);
	expect((await ok("PUT", "/ai-fde/api/verifyStencilState", { ...lookup, expectedState: "PUBLISHED" })).valid).toBe(true);
	expect((await ok("PUT", "/verifyStencilState", { ...lookup, expectedState: "DRAFT" })).valid).toBe(false);
	const recalled = await ok("POST", "/ai-fde/api/recallReviewRequest", lookup);
	expect(recalled.reviewRequested).toBe(false);
	expect(recalled.reviewers[0].status).toBe("ASSIGNED");
	const [persistedReview] = await pg`select document from stencils where rid = ${id}`;
	expect(persistedReview.document.state).toBe("PUBLISHED");
	expect(persistedReview.document.reviewRequested).toBe(false);
	expect(persistedReview.document.reviews[0].comment).toBe("ready");
	const copy = await ok("POST", "/ai-fde/api/copyStencil", { ...lookup, title: "Independent copy" });
	expect(copy.id).not.toBe(id);
	expect(copy.title).toBe("Independent copy");
	expect(copy.slides).toEqual(reverted.slides);
	expect(copy.reviews).toEqual([]);
	await ok("PUT", "/promoteStencil", { stencilRid: copy.id, slides: [{ text: "independent" }] });
	expect((await ok("POST", "/loadDecoratedStencil", lookup)).stencil.slides).toEqual([{ text: "original" }]);
	const readonly = await create("/ai-fde/api/createReadonlyStencil", "Snapshot");
	expect(readonly.readonly).toBe(true);
	expect((await ok("POST", "/ai-fde/api/loadDecoratedStencil", { stencilRid: readonly.id })).stencil.readonly).toBe(true);
	expect((await call("PUT", "/promoteStencil", { stencilRid: readonly.id })).status).toBe(409);
	const outsider = { ...currentUser(), id: "outsider", isAdmin: false };
	const forbidden = await userContext.run(outsider, () => call("POST", "/loadDecoratedStencil", lookup));
	expect(forbidden.status).toBe(403);
	expect((await call("DELETE", "/ai-fde/api/deleteStencil", { stencilRid: copy.id })).status).toBe(204);
	expect(await pg`select rid from stencils where rid = ${copy.id}`).toHaveLength(0);
	expect((await call("POST", "/loadDecoratedStencil", { stencilRid: copy.id })).status).toBe(404);
	for (const rid of [id, createdV2.id, readonly.id]) expect((await call("DELETE", "/deleteStencil", { stencilRid: rid })).status).toBe(204);
});

test("binary upload hashes bytes and reads exact content across both locators", async () => {
	const artifactGid = `artifact-${crypto.randomUUID()}`;
	const data = Buffer.from("tiny stencil image");
	const stored = await ok("POST", "/ai-fde/api/binary", { artifactGid, data: data.toString("base64"), contentType: "image/png", name: "slide.png" });
	expect(stored.size).toBe(data.length);
	expect(stored.hash).toBe("2a5a5f8f34c84d1e3a603b2b79164383a69757986b5fae684268fb9de6b52480");
	const duplicate = await ok("POST", "/ai-fde/api/binary", { artifactGid, data: data.toString("base64") });
	expect(duplicate).toEqual(stored);
	const [count] = await pg`select count(*)::int as total from stencil_binaries where artifact_gid = ${artifactGid}`;
	expect(count.total).toBe(1);
	for (const path of [`/binary/${stored.hash}`, `/binary/${artifactGid}/${stored.hash}`]) {
		const response = await call("GET", path);
		expect(response.status).toBe(200);
		expect(Buffer.from(await response.arrayBuffer())).toEqual(data);
	}
	for (const path of [`/binary/metadata/${stored.hash}`, `/binary/metadata/${artifactGid}/${stored.hash}`]) {
		const metadata = await ok("GET", path);
		expect(metadata.size).toBe(data.length);
		expect(metadata.name).toBe("slide.png");
	}
	expect((await call("GET", `/binary/wrong/${stored.hash}`)).status).toBe(404);
	expect((await call("POST", "/binary", { data: "%%%" })).status).toBe(400);
	await pg`delete from stencil_binaries where artifact_gid = ${artifactGid}`;
});

test("pack and product queries reuse persisted app configuration and filter templates", async () => {
	const packId = `pack-${crypto.randomUUID()}`;
	const pack = { id: packId, deckTemplates: [
		{ deckTemplateId: definitionId, deployNumber: 1, title: "Old template", slideTemplates: [{ id: "old" }] },
		{ deckTemplateId: definitionId, deployNumber: 2, title: "New template", slideTemplates: [{ id: "new" }] },
	], slideConfiguration: { text: { fontSize: 16 } } };
	const documents = await kvGet<Record<string, unknown[]>>("app-config", "documents") ?? {};
	const key = `stencil|namespace:default|${packId}`;
	await kvSet("app-config", "documents", { ...documents, [key]: [{ version: 1, author: currentUser().id, timestamp: new Date().toISOString(), message: null, content: pack }] });
	const packs = await ok("GET", "/ai-fde/api/stencilPacks");
	expect(packs.stencilPacks.find((entry: { id: string }) => entry.id === packId)).toEqual(pack);
	expect(await ok("GET", `/stencilPack/${packId}`)).toEqual(pack);
	const templates = await ok("GET", "/ai-fde/api/deployedDeckTemplates");
	expect(templates.deployedDeckTemplates.filter((entry: { deckTemplateId: string }) => entry.deckTemplateId === definitionId)).toEqual([pack.deckTemplates[1]]);
	const all = await ok("PUT", "/ai-fde/api/deployedDeckTemplatesV2", { deckTemplateIds: [definitionId], loadAllVersions: true });
	expect(all.deployedDeckTemplates).toEqual(pack.deckTemplates);
	const empty = await ok("PUT", "/deployedDeckTemplatesV2", { deckTemplateIds: ["missing"] });
	expect(empty.deployedDeckTemplates).toEqual([]);
	const metadata = await ok("GET", "/ai-fde/api/deployedDeckTemplatesMetadata");
	expect(metadata.deployedDeckTemplateMetadata).toContainEqual({ deckTemplateId: definitionId, deployNumber: 2, title: "New template" });
	const metadataV2 = await ok("PUT", "/ai-fde/api/deployedDeckTemplatesMetadataV2", { deckTemplateIds: [definitionId], loadAllVersions: true });
	expect(metadataV2.deployedDeckTemplateMetadata).toHaveLength(2);
	expect(metadataV2.deployedDeckTemplateMetadata[0].slideTemplates).toBeUndefined();
	const deployed = await ok("PUT", "/ai-fde/api/deployedDeckTemplate", { deckTemplateId: definitionId, deployNumber: 1 });
	expect(deployed.deckTemplate).toEqual(pack.deckTemplates[0]);
	for (const [method, path] of [["GET", "/product/loadSlideConfiguration"], ["PUT", "/product/loadSlideConfigurationV2"]]) expect((await ok(method, path)).config.text).toEqual({ fontSize: 16 });
	const valid = await ok("PUT", "/ai-fde/api/validateStencilPack", { stencilPack: pack });
	expect(valid).toEqual({ valid: true, errors: [] });
	expect((await ok("PUT", "/validateStencilPack", { stencilPack: {} })).valid).toBe(false);
	const invalid = await ok("PUT", "/validateStencilPack", { stencilPack: { ...pack, deckTemplates: [pack.deckTemplates[0], pack.deckTemplates[0]] } });
	expect(invalid.valid).toBe(false);
	expect(invalid.errors).toContain(`duplicate template ${definitionId}:1`);
	await kvSet("app-config", "documents", documents);
});

test("aggregations compute results and user information comes from account records", async () => {
	const aggregation = await ok("PUT", "/ai-fde/api/aggregationFieldValues", { fields: [
		{ id: "total", operation: "sum", values: [2, 4, 6] },
		{ id: "mean", operation: "average", values: [2, 4, 6] },
		{ id: "count", operation: "count", values: [null, 3] },
	] });
	expect(aggregation.fieldValues).toEqual({ total: 12, mean: 4, count: 2 });
	const extrema = await ok("PUT", "/ai-fde/api/aggregationFieldValues", { fields: [
		{ id: "low", operation: "min", values: [-4, 9, null] },
		{ id: "high", operation: "max", values: [-4, 9, null] },
		{ id: "empty", operation: "average", values: [] },
	] });
	expect(extrema.fieldValues).toEqual({ low: -4, high: 9, empty: null });
	expect((await call("PUT", "/ai-fde/api/aggregationFieldValues", { fields: [{ id: "bad", operation: "unknown", values: [1] }] })).status).toBe(400);
	const changed = await ok("PUT", "/aggregationFieldValues", { fields: [{ id: "total", operation: "sum", values: [3, 9] }, { id: "mean", operation: "average", values: [3, 9] }] });
	expect(changed.fieldValues).toEqual({ total: 12, mean: 6 });
	const account = await createUser({ username: `stencil-${crypto.randomUUID()}`, displayName: "Stencil reader" });
	try {
		const me = await userContext.run(asCurrent(account), () => ok("GET", "/ai-fde/api/me"));
		expect(me.userId).toBe(account.id);
		expect(me.displayName).toBe("Stencil reader");
		expect(await ok("GET", `/user/${me.userId}`)).toEqual(me);
		expect((await call("GET", "/user/not-a-user")).status).toBe(404);
	} finally {
		await deleteUser(account.id);
	}
});
