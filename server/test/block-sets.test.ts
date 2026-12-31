import { expect, spyOn, test } from "bun:test";
import { fallbackUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

await loadServices();

const responseFor = async (method: string, path: string, payload?: unknown) => {
	const url = new URL(`http://localhost/marketplace/api${path}`);
	const binary = payload instanceof Uint8Array;
	const req = new Request(url, {
		method,
		body: binary ? payload : payload === undefined ? undefined : JSON.stringify(payload),
		headers: { "content-type": binary ? "application/octet-stream" : "application/json" },
	});
	return dispatch(req, url, url.pathname);
};

const call = async (method: string, path: string, payload?: unknown) => {
	const response = await responseFor(method, path, payload);
	expect(response?.status).toBe(200);
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response.headers.get("content-type")?.includes("application/json") ? response.json() : new Uint8Array(await response.arrayBuffer());
};

const setup = async () => {
	const market = `ri.marketplace.main.marketplace.${crypto.randomUUID()}`;
	const { blockSetVersionId: id, blockSetId: product } = await call("POST", `/block-sets/v2/${market}/version`, { metadata: { label: "Initial" } });
	expect(typeof id).toBe("string");
	expect(typeof product).toBe("string");
	return { market, id, product };
};

test("block set products, draft metadata, shapes and publication persist across calls", async () => {
	const { market, id, product } = await setup();
	await call("PUT", `/block-sets/${product}/metadata`, { name: "Demo product" });
	expect(await call("GET", `/block-sets/${product}/metadata`)).toMatchObject({ name: "Demo product", deprecated: false });
	await call("PUT", `/block-sets/v2/pending/version/${id}/metadata`, { channel: "preview" });
	await call("PUT", `/block-sets/v3/pending/version/${id}/metadata`, { label: "Draft" });
	await call("POST", "/block-sets/v3/pending/versions/metadata/batchUpdate", { updates: { [id]: { releaseNote: "Batch" } } });
	const expectedMetadata = { channel: "preview", label: "Draft", releaseNote: "Batch" };
	expect(await call("GET", `/block-sets/v2/pending/version/${id}/metadata`)).toMatchObject({ metadata: expectedMetadata });
	expect(await call("POST", "/block-sets/v2/pending/version/metadata/batchGet", { blockSetVersionIds: [id, "missing"] })).toMatchObject({ metadata: { [id]: expectedMetadata } });
	await call("PUT", `/block-sets/v2/pending/version/${id}/specs`, { outputSpecs: [{ id: "report", kind: "dataset" }], blocks: { blockA: { kind: "dataset" } } });
	expect(await call("GET", `/block-sets/v2/version/${id}/specs`)).toMatchObject({ outputSpecs: [{ id: "report" }] });
	expect(await call("PUT", `/block-sets/v3/pending/version/${id}/apis`, { type: "generate", generate: { inputOverrides: { source: "sourceApi" } } })).toMatchObject({ generate: { inputOverrides: { source: "sourceApi" } } });
	const { loadBlockSets } = await import("../services/block-sets");
	expect((await loadBlockSets()).versions[id].apis).toEqual({ type: "generate", generate: { inputOverrides: { source: "sourceApi" } } });
	await call("PUT", `/block-sets/pending/version/${id}/input/source/about`, { fallbackTitle: "Pipeline source" });
	await call("PUT", `/block-sets/pending/version/${id}/input/source/metadata`, { required: true });
	await call("PUT", `/block-sets/pending/version/${id}/input/metadata/batchUpdate`, { updates: { source: { presets: ["default"] } } });
	const shapes = await call("GET", `/block-sets/pending/version/${id}/shapes`);
	expect(shapes.inputShapes.source.metadata).toEqual({ about: { fallbackTitle: "Pipeline source" }, required: true, presets: ["default"], apiName: "sourceApi" });
	expect(shapes.outputShapes.report.kind).toBe("dataset");
	expect(await call("GET", `/block-sets/v2/pending/version/${id}/shapes`)).toEqual(shapes);
	expect(await call("GET", `/block-sets/v2/pending/version/${id}/shapes/roots`)).toMatchObject({ rootShapes: { report: { kind: "dataset" } } });
	expect(await call("GET", `/block-sets/v2/pending/version/${id}/blocks`)).toMatchObject({ blocks: { blockA: { kind: "dataset" } } });
	expect(await call("GET", `/block-sets/v2/pending/version/${id}/acknowledgements`)).toMatchObject({ acknowledgements: ["source"] });
	const diff = await call("GET", `/block-sets/v2/pending/version/${id}/diff`);
	expect(diff.added).toContain("outputSpecs");
	expect(await call("GET", `/block-sets/v2/pending/version/${id}/diff/summary`)).toMatchObject({ added: diff.added.length });
	expect((await call("GET", `/block-sets/v2/pending/list?marketplaceRid=${market}`)).values).toMatchObject([{ blockSetVersionId: id }]);
	expect(await call("GET", `/block-sets/v2/version/${id}/validate`)).toEqual({ valid: true, errors: [] });
	await call("POST", `/block-sets/v2/pending/version/${id}/finalize`, { semverOverride: "2.3.4" });
	expect(await call("GET", `/block-sets/v3/version/${id}/status`)).toMatchObject({ status: { type: "finalized" } });
	expect(await call("GET", `/block-sets/${market}/${product}/v2`)).toMatchObject({ versions: [{ versionId: id, versionName: "2.3.4" }] });
	expect(await call("POST", `/block-sets/${market}/list`, { query: "demo" })).toMatchObject({ values: [{ id: product }] });
	expect(await call("POST", `/block-sets/${market}/list`, { query: "absent" })).toMatchObject({ values: [] });
	expect(await call("GET", `/block-sets/${market}/version/${id}`)).toMatchObject({ versionId: id, blockSet: { id: product, blocks: { blockA: { kind: "dataset" } } } });
	const published = await call("GET", `/block-sets/${market}/version/${id}/shapes`);
	expect(published.outputShapes.report).toEqual({ id: "report", kind: "dataset" });
	expect(published.inputShapes.source.metadata).toEqual(shapes.inputShapes.source.metadata);
	expect((await call("GET", `/block-sets/v2/pending/list?marketplaceRid=${market}`)).values).toEqual([]);
});

test("bulk creation exposes distinct drafts and abort updates both status APIs", async () => {
	const { market } = await setup();
	const { responses: [first, second] } = await call("POST", `/block-sets/v2/${market}/versions/bulk`, { requests: [{ metadata: { label: "first" } }, { metadata: { label: "second" } }] });
	const id = first.blockSetVersionId;
	const other = second.blockSetVersionId;
	expect(id).not.toBe(other);
	expect(await call("GET", `/block-sets/v2/pending/version/${other}/metadata`)).toMatchObject({ metadata: { label: "second" } });
	await call("PUT", `/block-sets/v2/pending/version/${id}/specs`, { outputSpecs: [{ id: "duplicate" }, { id: "duplicate" }] });
	expect(await call("GET", `/block-sets/v2/version/${id}/validate`)).toEqual({ valid: false, errors: [{ errorLevel: "ERROR", error: { type: "duplicateOutputShapes", duplicateOutputShapes: { shapeId: "duplicate" } } }] });
	expect(await call("GET", `/block-sets/v2/version/${id}/status`)).toMatchObject({ type: "idle" });
	await call("POST", `/block-sets/${market}/version/${id}/abort`);
	expect(await call("GET", `/block-sets/v2/version/${id}/status`)).toMatchObject({ type: "aborted" });
	const aborted = await call("GET", `/block-sets/v3/version/${id}/status`);
	const pending = await call("GET", `/block-sets/v3/version/${other}/status`);
	expect(pending.status.idle.validationErrors).toEqual([]);
	expect(await call("POST", "/block-sets/v3/version/status/batchGet", { blockSetVersionIds: [id, other, "missing"] })).toEqual({ statuses: { [id]: aborted, [other]: pending } });
});

test("version documents, attachment bytes, statistics and dependency discovery use real data", async () => {
	const { market, id } = await setup();
	const documentation = { freeForm: { type: "markdown", markdown: "# Hello" }, attachments: [] };
	const changelog = { changelog: { type: "markdown", markdown: "Initial" } };
	await call("PUT", `/block-sets/${market}/version/${id}/documentation`, documentation);
	await call("PUT", `/block-sets/${market}/version/${id}/changelog`, changelog);
	expect(await call("GET", `/block-sets/${market}/version/${id}/documentation`)).toEqual(documentation);
	expect(await call("GET", `/block-sets/${market}/version/${id}/changelog`)).toEqual(changelog);
	const bytes = Uint8Array.of(0, 211, 1, 255);
	const { attachmentId } = await call("POST", `/block-sets/${market}/version/${id}/attachments?filename=hello.bin&mimeType=application/octet-stream`, bytes);
	expect(await call("GET", `/block-sets/${market}/version/${id}/attachments/${attachmentId}`)).toEqual(bytes);
	expect(await call("GET", `/block-sets/${market}/version/${id}/attachments/${attachmentId}/use-cookie-auth`)).toEqual(bytes);
	expect(await call("GET", `/block-sets/version/${id}/granular-statistics`)).toMatchObject({ attachmentCount: 1 });
	expect(await call("GET", `/block-sets/version/${id}/granular-statistics-v3`)).toMatchObject({ attachmentCount: 1 });
	const preview = await call("POST", `/block-sets/version/${id}/preview-discovery`, { resources: [{ rid: "source", kind: "dataset" }, { rid: "pipeline", kind: "pipeline", inputDatasets: ["source"] }], roots: ["pipeline"] });
	expect(preview.manifest.blocks.map((block: { resourceRid: string }) => block.resourceRid).sort()).toEqual(["pipeline", "source"]);
	const invalid = await call("POST", `/block-sets/version/${id}/preview-discovery`, { resources: [], roots: ["missing"] });
	expect(invalid.errors[0].code).toBe("UNKNOWN_ROOT");
});

test("block sets read manifests from the existing marketplace packaging store", async () => {
	const market = `ri.marketplace.main.marketplace.${crypto.randomUUID()}`;
	const product = `packaged-${crypto.randomUUID()}`;
	const createUrl = new URL("http://localhost/marketplace/api/packaging/products");
	const created = await dispatch(new Request(createUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: product, name: "Imported package", marketplaceRid: market }) }), createUrl, createUrl.pathname);
	expect(created?.status).toBe(201);
	const versionUrl = new URL(`http://localhost/marketplace/api/packaging/products/${product}/versions`);
	const published = await dispatch(new Request(versionUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ resources: [{ rid: "packaged-source", kind: "dataset" }], roots: ["packaged-source"] }) }), versionUrl, versionUrl.pathname);
	expect(published?.status).toBe(201);
	const version = await published?.json();
	expect(await call("GET", `/block-sets/${market}/version/${version.versionId}`)).toMatchObject({ blockSet: { id: product, metadata: { name: "Imported package" } } });
	expect(await call("GET", `/block-sets/version/${version.versionId}/granular-statistics`)).toMatchObject({ blockCount: 1, outputShapeCount: 1 });
	const preview = await call("POST", `/block-sets/version/${version.versionId}/preview-discovery`, {});
	expect(preview.manifest.hash).toBe(version.manifest.hash);
});

test("deprecation creates finalized versions the client can poll without changing old versions", async () => {
	const { market, id, product } = await setup();
	expect((await responseFor("POST", `/block-sets/${product}/deprecate`))?.status).toBe(409);
	await call("PUT", `/block-sets/v2/pending/version/${id}/specs`, { blocks: { source: { kind: "dataset" } }, outputSpecs: [{ id: "output" }] });
	await call("POST", `/block-sets/v2/pending/version/${id}/finalize`, { semverOverride: "1.0.0" });
	const deprecated = await call("POST", `/block-sets/${product}/deprecate`);
	expect(deprecated.newBlockSetVersionId).not.toBe(id);
	expect(await call("GET", `/block-sets/${product}/metadata`)).toMatchObject({ deprecated: true });
	expect(await call("GET", `/block-sets/v3/version/${deprecated.newBlockSetVersionId}/status`)).toMatchObject({ status: { type: "finalized" } });
	expect(await call("GET", `/block-sets/${market}/version/${deprecated.newBlockSetVersionId}`)).toMatchObject({ blockSet: { id: product, blocks: { source: { kind: "dataset" } } } });
	expect(await call("GET", `/block-sets/v2/pending/version/${deprecated.newBlockSetVersionId}/metadata`)).toMatchObject({ metadata: { deprecated: true, startingVersionId: id } });
	const restored = await call("POST", `/block-sets/${product}/undeprecate`);
	expect(restored.newBlockSetVersionId).not.toBe(deprecated.newBlockSetVersionId);
	expect(await call("GET", `/block-sets/${product}/metadata`)).toMatchObject({ deprecated: false });
	expect(await call("GET", `/block-sets/v3/version/${restored.newBlockSetVersionId}/status`)).toMatchObject({ status: { type: "finalized" } });
	expect(await call("GET", `/block-sets/v2/pending/version/${restored.newBlockSetVersionId}/metadata`)).toMatchObject({ metadata: { deprecated: false, startingVersionId: deprecated.newBlockSetVersionId } });
	expect(await call("GET", `/block-sets/v2/pending/version/${deprecated.newBlockSetVersionId}/metadata`)).toMatchObject({ metadata: { deprecated: true } });
	const versions = await call("GET", `/block-sets/${market}/${product}/v2`);
	expect(versions.versions.map((version: { versionId: string }) => version.versionId)).toEqual([id, deprecated.newBlockSetVersionId, restored.newBlockSetVersionId]);
});

test("concurrent product and draft updates retain both writes in postgres", async () => {
	const { market, id, product } = await setup();
	await Promise.all([
		call("PUT", `/block-sets/${product}/metadata`, { name: "Concurrent product" }),
		call("PUT", `/block-sets/${product}/metadata`, { description: "Retained description" }),
		call("PUT", `/block-sets/v2/pending/version/${id}/metadata`, { channel: "stable" }),
		call("PUT", `/block-sets/v2/pending/version/${id}/metadata`, { version: "3.0.0" }),
	]);
	expect(await call("GET", `/block-sets/${product}/metadata`)).toMatchObject({ name: "Concurrent product", description: "Retained description" });
	expect(await call("GET", `/block-sets/v2/pending/version/${id}/metadata`)).toMatchObject({ metadata: { channel: "stable", version: "3.0.0" } });
	const { kvGet } = await import("../db");
	const persisted = await kvGet<{ products: Record<string, { metadata: unknown }>; versions: Record<string, { metadata: unknown }> }>("block-set-service", "state");
	expect(persisted?.products[product].metadata).toMatchObject({ name: "Concurrent product", description: "Retained description" });
	expect(persisted?.versions[id].metadata).toMatchObject({ channel: "stable", version: "3.0.0" });
	expect((await call("GET", `/block-sets/v2/pending/list?marketplaceRid=${market}`)).values).toMatchObject([{ blockSetVersionId: id }]);
});

test("failed finalization preserves the draft and clone diffs track persisted edits", async () => {
	const { market, id } = await setup();
	await call("PUT", `/block-sets/v2/pending/version/${id}/metadata`, { version: "1.0.0" });
	await call("PUT", `/block-sets/v2/pending/version/${id}/specs`, { outputSpecs: [{ id: "output" }], blocks: { original: { kind: "dataset" } } });
	await call("POST", `/block-sets/v2/pending/version/${id}/finalize`, {});
	const { blockSetVersionId: clone } = await call("POST", `/block-sets/v2/${market}/version`, { startingVersion: { startingVersion: id } });
	expect(await call("GET", `/block-sets/v2/pending/version/${clone}/diff/summary`)).toEqual({ added: 0, removed: 0, modified: 0 });
	await call("PUT", `/block-sets/v2/pending/version/${clone}/metadata`, { version: "2.0.0", releaseNote: "Second release" });
	await call("PUT", `/block-sets/v2/pending/version/${clone}/specs`, { outputSpecs: [{ id: "duplicate" }, { id: "duplicate" }], blocks: { replacement: { kind: "pipeline" } } });
	const rejected = await responseFor("POST", `/block-sets/v2/pending/version/${clone}/finalize`, { semverOverride: "must-not-persist" });
	expect(rejected?.status).toBe(400);
	expect(await rejected?.json()).toMatchObject({ valid: false, errors: [{ errorLevel: "ERROR", error: { type: "duplicateOutputShapes", duplicateOutputShapes: { shapeId: "duplicate" } } }] });
	const { loadBlockSets } = await import("../services/block-sets");
	const state = await loadBlockSets();
	expect(state.versions[clone].status).toBe("idle");
	expect(state.versions[clone].finalizedAt).toBeUndefined();
	expect(state.versions[clone].metadata.version).toBe("2.0.0");
	expect(state.versions[id].specs.blocks).toEqual({ original: { kind: "dataset" } });
	const diff = await call("GET", `/block-sets/v2/pending/version/${clone}/diff`);
	expect(diff.added).toEqual(["releaseNote"]);
	expect(diff.removed).toEqual([]);
	expect(diff.modified.sort()).toEqual(["blocks", "outputSpecs", "version"]);
	expect(await call("GET", `/block-sets/v2/pending/version/${clone}/diff/summary`)).toEqual({ added: 1, removed: 0, modified: 3 });
	await call("PUT", `/block-sets/v2/pending/version/${clone}/specs`, { outputSpecs: [{ id: "replacement" }] });
	await call("POST", `/block-sets/v2/pending/version/${clone}/finalize`, {});
	expect((await loadBlockSets()).versions[clone].status).toBe("finalized");
	expect(await call("GET", `/block-sets/${market}/version/${clone}`)).toMatchObject({ blockSet: { blocks: { replacement: { kind: "pipeline" } } } });
	expect((await call("GET", `/block-sets/v2/pending/list?marketplaceRid=${market}`)).values).toEqual([]);
});

test("bulk creation is atomic when a later starting version is missing", async () => {
	const { market, id } = await setup();
	const { kvGet } = await import("../db");
	const before = await kvGet("block-set-service", "state");
	const response = await responseFor("POST", `/block-sets/v2/${market}/versions/bulk`, { requests: [{ metadata: { label: "must not persist" } }, { startingVersion: { startingVersion: "missing" } }] });
	expect(response?.status).toBe(404);
	expect(await response?.json()).toMatchObject({ errorName: "BlockSetService:VersionNotFound" });
	expect(await kvGet("block-set-service", "state")).toEqual(before);
	const pending = await call("GET", `/block-sets/v2/pending/list?marketplaceRid=${market}`);
	expect(pending.values.map((version: { blockSetVersionId: string }) => version.blockSetVersionId)).toEqual([id]);
	const { responses } = await call("POST", `/block-sets/v2/${market}/versions/bulk`, {
		requests: [{ metadata: { label: "Recovered first" } }, { metadata: { label: "Recovered second" } }],
	});
	expect(responses).toHaveLength(2);
	expect(responses[0].blockSetId).not.toBe(responses[1].blockSetId);
	for (const [index, created] of responses.entries()) {
		expect(await call("GET", `/block-sets/v2/pending/version/${created.blockSetVersionId}/metadata`)).toMatchObject({
			metadata: { id: created.blockSetId, label: index === 0 ? "Recovered first" : "Recovered second" },
		});
	}
	const recovered = await call("GET", `/block-sets/v2/pending/list?marketplaceRid=${market}`);
	expect(recovered.values.map((version: { blockSetVersionId: string }) => version.blockSetVersionId).sort()).toEqual([id, ...responses.map((version: { blockSetVersionId: string }) => version.blockSetVersionId)].sort());
});

test("rapid product status changes keep version timestamps and lineage ordered", async () => {
	const { market, id, product } = await setup();
	await call("POST", `/block-sets/v2/pending/version/${id}/finalize`, {});
	const clock = spyOn(Date, "now").mockReturnValue(Date.parse("2099-01-01T00:00:00.000Z"));
	try {
		const deprecated = await call("POST", `/block-sets/${product}/deprecate`);
		const restored = await call("POST", `/block-sets/${product}/undeprecate`);
		const { kvGet } = await import("../db");
		const state = await kvGet<{ versions: Record<string, { createdAt: string; startingVersionId: string }> }>("block-set-service", "state");
		if (!state) throw new Error("missing persisted block set state");
		const before = state.versions[deprecated.newBlockSetVersionId];
		const after = state.versions[restored.newBlockSetVersionId];
		expect(Date.parse(after.createdAt)).toBeGreaterThan(Date.parse(before.createdAt));
		expect(after.startingVersionId).toBe(deprecated.newBlockSetVersionId);
		const versions = await call("GET", `/block-sets/${market}/${product}/v2`);
		expect(versions.versions.map((version: { versionId: string }) => version.versionId)).toEqual([id, deprecated.newBlockSetVersionId, restored.newBlockSetVersionId]);
	} finally {
		clock.mockRestore();
	}
});

test("draft listing filters persisted groups, visibility, products and aborted versions", async () => {
	const { market, id, product } = await setup();
	await call("POST", `/block-sets/v2/pending/version/${id}/finalize`, {});
	const { responses } = await call("POST", `/block-sets/v2/${market}/versions/bulk`, {
		requests: [
			{ startingVersion: { startingVersion: id }, draftGroupRid: "group-a" },
			{ startingVersion: { startingVersion: id }, draftGroupRid: "group-b" },
			{ startingVersion: { startingVersion: id }, draftGroupRid: "group-a", isListable: false },
		],
	});
	const first = responses[0].blockSetVersionId;
	const second = responses[1].blockSetVersionId;
	const other = await setup();
	const list = `/block-sets/v2/pending/list?marketplaceRid=${market}&blockSetId=${product}`;
	const page = await call("GET", `${list}&limit=1`);
	expect(page.values).toHaveLength(1);
	expect(page.nextPageToken).toBe("1");
	const next = await call("GET", `${list}&limit=1&pageToken=${page.nextPageToken}`);
	expect(next.values).toHaveLength(1);
	expect(next.nextPageToken).toBeNull();
	expect([...page.values, ...next.values].map((value: { blockSetVersionId: string }) => value.blockSetVersionId).sort()).toEqual([first, second].sort());
	expect((await call("GET", `${list}&groupFilter=group-a`)).values).toMatchObject([{ blockSetVersionId: first }]);
	expect((await call("GET", `${list}&groupFilter=missing`)).values).toEqual([]);
	expect((await call("GET", `/block-sets/v2/pending/list?marketplaceRid=${market}&blockSetId=${other.product}`)).values).toEqual([]);
	await call("POST", `/block-sets/${market}/version/${first}/abort`);
	expect((await call("GET", list)).values).toMatchObject([{ blockSetVersionId: second }]);
	expect((await responseFor("POST", `/block-sets/v2/${other.market}/version`, { startingVersion: { startingVersion: id } }))?.status).toBe(404);
});

test("documents and binary attachments stay scoped to their marketplace and cloned version", async () => {
	const { market, id } = await setup();
	const documentation = { freeForm: { type: "markdown", markdown: "Source documentation" }, attachments: [] };
	const changelog = { changelog: { type: "markdown", markdown: "Source changelog" } };
	await call("PUT", `/block-sets/${market}/version/${id}/documentation`, documentation);
	await call("PUT", `/block-sets/${market}/version/${id}/changelog`, changelog);
	const bytes = Uint8Array.of(0, 255, 42);
	const { attachmentId } = await call("POST", `/block-sets/${market}/version/${id}/attachments?filename=source.bin&mimeType=application/octet-stream&isThumbnail=true`, bytes);
	expect(await call("GET", `/block-sets/v2/pending/version/${id}/metadata`)).toMatchObject({ metadata: { thumbnailAttachmentId: attachmentId } });
	await call("POST", `/block-sets/v2/pending/version/${id}/finalize`, {});
	const { blockSetVersionId: clone } = await call("POST", `/block-sets/v2/${market}/version`, { startingVersion: { startingVersion: id } });
	await call("PUT", `/block-sets/${market}/version/${clone}/documentation`, { ...documentation, attachments: [attachmentId] });
	await call("PUT", `/block-sets/${market}/version/${clone}/changelog`, { changelog: { type: "markdown", markdown: "Clone changelog" } });
	expect(await call("GET", `/block-sets/${market}/version/${id}/documentation`)).toMatchObject({ ...documentation, thumbnail: { id: attachmentId } });
	expect(await call("GET", `/block-sets/${market}/version/${id}/changelog`)).toEqual(changelog);
	expect(await call("GET", `/block-sets/${market}/version/${clone}/documentation`)).toMatchObject({ attachments: [{ id: attachmentId, filename: "source.bin", mimeType: "application/octet-stream" }], thumbnail: { id: attachmentId } });
	expect(await call("GET", `/block-sets/${market}/version/${clone}/changelog`)).toMatchObject({ changelog: { markdown: "Clone changelog" } });
	for (const suffix of ["", "/use-cookie-auth"]) {
		const download = await responseFor("GET", `/block-sets/${market}/version/${clone}/attachments/${attachmentId}${suffix}`);
		expect(download?.status).toBe(200);
		if (!download) throw new Error("attachment download was unhandled");
		expect(download.headers.get("content-type")).toBe("application/octet-stream");
		expect(download.headers.get("content-disposition")).toContain("source.bin");
		expect(new Uint8Array(await download.arrayBuffer())).toEqual(bytes);
		expect((await responseFor("GET", `/block-sets/other-market/version/${clone}/attachments/${attachmentId}${suffix}`))?.status).toBe(404);
	}
	for (const field of ["documentation", "changelog", "shapes"]) {
		expect((await responseFor("GET", `/block-sets/other-market/version/${clone}/${field}`))?.status).toBe(404);
	}
});

test("input shape edits persist across clones and reject finalized or aborted drafts", async () => {
	const { market, id } = await setup();
	await call("PUT", `/block-sets/pending/version/${id}/input/source/about`, { fallbackTitle: "Original source" });
	await call("PUT", `/block-sets/pending/version/${id}/input/source/metadata`, { required: true });
	await call("PUT", `/block-sets/pending/version/${id}/input/metadata/batchUpdate`, { updates: { source: { presets: ["original"] }, lookup: { required: false } } });
	const original = await call("GET", `/block-sets/pending/version/${id}/shapes`);
	expect(original.inputShapes.source.metadata).toEqual({ about: { fallbackTitle: "Original source" }, required: true, presets: ["original"] });
	expect(original.inputShapes.lookup.metadata).toEqual({ required: false });
	await call("POST", `/block-sets/v2/pending/version/${id}/finalize`, {});
	const published = await call("GET", `/block-sets/${market}/version/${id}/shapes`);
	expect(published.inputShapes.source.metadata).toEqual(original.inputShapes.source.metadata);
	const { blockSetVersionId: clone } = await call("POST", `/block-sets/v2/${market}/version`, { startingVersion: { startingVersion: id } });
	await call("PUT", `/block-sets/pending/version/${clone}/input/source/about`, { fallbackDescription: "Clone description" });
	await call("PUT", `/block-sets/pending/version/${clone}/input/metadata/batchUpdate`, { updates: { source: { presets: ["replacement"] } } });
	const cloned = await call("GET", `/block-sets/pending/version/${clone}/shapes`);
	expect(cloned.inputShapes.source.metadata).toEqual({ about: { fallbackTitle: "Original source", fallbackDescription: "Clone description" }, required: true, presets: ["replacement"] });
	expect(cloned.inputShapes.lookup).toEqual(original.inputShapes.lookup);
	expect(await call("GET", `/block-sets/${market}/version/${id}/shapes`)).toEqual(published);
	await call("POST", `/block-sets/${market}/version/${clone}/abort`);
	for (const version of [id, clone]) {
		for (const suffix of ["source/about", "source/metadata", "metadata/batchUpdate"]) {
			expect((await responseFor("PUT", `/block-sets/pending/version/${version}/input/${suffix}`, { updates: { source: { required: false } }, fallbackTitle: "Rejected", required: false }))?.status).toBe(409);
		}
	}
	expect(await call("GET", `/block-sets/${market}/version/${id}/shapes`)).toEqual(published);
	expect(await call("GET", `/block-sets/pending/version/${clone}/shapes`)).toEqual(cloned);
	const { kvGet } = await import("../db");
	const stored = await kvGet<{ versions: Record<string, { status: string; inputMetadata: Record<string, unknown>; inputAbout: Record<string, unknown> }> }>("block-set-service", "state");
	expect(stored?.versions[id]).toMatchObject({ status: "finalized", inputMetadata: { source: { required: true, presets: ["original"] } } });
	expect(stored?.versions[clone]).toMatchObject({ status: "aborted", inputMetadata: { source: { required: true, presets: ["replacement"] } }, inputAbout: { source: { fallbackTitle: "Original source", fallbackDescription: "Clone description" } } });
});

test("pending owner filtering uses the persisted creator and composes with group filters", async () => {
	const market = `ri.marketplace.main.marketplace.${crypto.randomUUID()}`;
	const firstUser = { ...fallbackUser, id: `creator-${crypto.randomUUID()}` };
	const secondUser = { ...fallbackUser, id: `creator-${crypto.randomUUID()}` };
	const create = (user: typeof fallbackUser, group: string) => userContext.run(user, () => call("POST", `/block-sets/v2/${market}/version`, { draftGroupRid: group }));
	const first = await create(firstUser, "shared");
	const second = await create(secondUser, "shared");
	const third = await create(firstUser, "other");
	const path = `/block-sets/v2/pending/list?marketplaceRid=${market}`;
	const ids = (result: { values: { blockSetVersionId: string }[] }) => result.values.map((version) => version.blockSetVersionId).sort();
	await userContext.run(firstUser, async () => {
		expect(ids(await call("GET", `${path}&createdByCurrentUser=true`))).toEqual([first.blockSetVersionId, third.blockSetVersionId].sort());
		expect(ids(await call("GET", `${path}&createdByCurrentUser=true&groupFilter=shared`))).toEqual([first.blockSetVersionId]);
		expect(ids(await call("GET", `${path}&createdByCurrentUser=false&groupFilter=shared`))).toEqual([first.blockSetVersionId, second.blockSetVersionId].sort());
	});
	await userContext.run(secondUser, async () => {
		expect(ids(await call("GET", `${path}&createdByCurrentUser=true`))).toEqual([second.blockSetVersionId]);
		expect(await call("GET", `/block-sets/v2/pending/version/${second.blockSetVersionId}/metadata`)).toMatchObject({ metadata: { createdByUser: secondUser.id } });
		await call("POST", `/block-sets/${market}/version/${second.blockSetVersionId}/abort`);
		expect(ids(await call("GET", `${path}&createdByCurrentUser=true`))).toEqual([]);
	});
	await userContext.run(firstUser, async () => {
		expect(ids(await call("GET", `${path}&createdByCurrentUser=true`))).toEqual([first.blockSetVersionId, third.blockSetVersionId].sort());
	});
});

test("published versions clone without mutating their source and lists paginate", async () => {
	const { market, id, product } = await setup();
	await call("PUT", `/block-sets/v2/pending/version/${id}/specs`, { outputSpecs: [{ id: "source" }], blocks: { one: {} } });
	await call("POST", `/block-sets/v2/pending/version/${id}/finalize`, { semverOverride: "1.0.0" });
	const draft = await call("POST", `/block-sets/v2/${market}/version`, { startingVersion: { startingVersion: id, shouldRefresh: false }, draftGroupRid: "group" });
	const next = draft.blockSetVersionId;
	expect(draft.blockSetId).toBe(product);
	expect(await call("GET", `/block-sets/v2/version/${next}/specs`)).toMatchObject({ outputSpecs: [{ id: "source" }] });
	await call("PUT", `/block-sets/v2/pending/version/${next}/metadata`, { version: "2.0.0" });
	expect(await call("GET", `/block-sets/v2/pending/version/${next}/diff`)).toMatchObject({ modified: ["version"], added: [], removed: [] });
	expect((await call("GET", `/block-sets/v2/pending/list?marketplaceRid=${market}&groupFilter=group&createdByCurrentUser=true`)).values).toMatchObject([{ blockSetVersionId: next }]);
	await call("POST", `/block-sets/v2/pending/version/${next}/finalize`, {});
	const first = await call("GET", `/block-sets/${market}/${product}/v2?limit=1`);
	expect(first.versions).toMatchObject([{ versionId: id, versionName: "1.0.0" }]);
	expect(first.nextPageToken).toBe("1");
	const second = await call("GET", `/block-sets/${market}/${product}/v2?limit=1&pageToken=${first.nextPageToken}`);
	expect(second.versions).toMatchObject([{ versionId: next, versionName: "2.0.0" }]);
	expect(second.nextPageToken).toBeNull();
	expect(await call("GET", `/block-sets/version/${next}/granular-statistics-v3`)).toMatchObject({ blockCount: 1, outputShapeCount: 1 });
	expect((await responseFor("PUT", `/block-sets/v2/pending/version/${id}/metadata`, { label: "forbidden" }))?.status).toBe(409);
	expect((await responseFor("POST", `/block-sets/${market}/version/${id}/abort`))?.status).toBe(409);
	expect((await responseFor("GET", `/block-sets/other-market/version/${id}`))?.status).toBe(404);
	expect((await responseFor("GET", "/block-sets/__proto__/metadata"))?.status).toBe(404);
	expect((await responseFor("POST", `/block-sets/v2/${market}/version`, { startingVersion: { startingVersion: "missing" } }))?.status).toBe(404);
});
