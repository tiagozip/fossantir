import { expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

await loadServices();

const call = async (method: string, path: string, payload?: unknown) => {
 const url = new URL(`http://localhost/marketplace/api${path}`);
 const binary = payload instanceof Uint8Array;
 const response = await dispatch(new Request(url, { method, headers: { "content-type": binary ? "application/octet-stream" : "application/json" }, body: binary ? payload : payload === undefined ? undefined : JSON.stringify(payload) }), url, url.pathname);
 expect(response?.status).toBe(200);
 if (!response) throw new Error(`unhandled ${path}`);
 return response.headers.get("content-type")?.includes("json") ? response.json() : new Uint8Array(await response.arrayBuffer());
};

const setup = async () => {
 const market = `ri.marketplace.main.marketplace.${crypto.randomUUID()}`;
 const created = await call("POST", `/block-sets/v2/${market}/version`, { blockSetId: `product-${crypto.randomUUID()}`, metadata: { version: "1.2.3", trackedByApollo: true } });
 const id = created.blockSetVersionId as string;
 const product = created.blockSetId as string;
 await call("PUT", `/block-sets/${product}/metadata`, { name: "Stateful package" });
 await call("PUT", `/block-sets/${market}/version/${id}/documentation`, { freeForm: { type: "markdown", markdown: "# Real docs" } });
 await call("PUT", `/block-sets/${market}/version/${id}/changelog`, { changelog: { type: "markdown", markdown: "Added output" } });
 await call("PUT", `/block-sets/v2/pending/version/${id}/specs`, { inputShapes: [{ id: "source", kind: "dataset" }], outputSpecs: [{ id: "result", kind: "dataset" }], blocks: { transform: { kind: "pipeline", inputs: ["source"], outputs: ["result"] } } });
 const uploaded = await call("POST", `/block-sets/${market}/version/${id}/attachments?filename=guide.txt&mimeType=text/plain`, new TextEncoder().encode("guide"));
 await call("POST", `/block-sets/v2/pending/version/${id}/finalize`, {});
 return { market, id, product, attachment: uploaded.attachmentId as string };
};

test("MarketplaceInstallablesService reads every block set view from persisted state", async () => {
 const { market, id, product, attachment } = await setup();
 expect(await call("POST", `/installation-app-service/${market}/blockSet/${product}`, { limit: 10 })).toMatchObject({ versions: [{ versionId: id, versionName: "1.2.3" }] });
 expect(await call("POST", `/installation-app-service/${market}/blockSet/list`, { query: "Stateful" })).toMatchObject({ values: [{ id: product }] });
 expect(await call("GET", `/installation-app-service/${market}/blockSet/version/${id}`)).toMatchObject({ blockSet: { id: product, blocks: { transform: { kind: "pipeline" } } } });
 expect(await call("GET", `/installation-app-service/${market}/blockSet/version/${id}/documentation`)).toMatchObject({ freeForm: { markdown: "# Real docs" } });
 expect(await call("GET", `/installation-app-service/${market}/blockSet/version/${id}/changelog`)).toMatchObject({ changelog: { markdown: "Added output" } });
 expect(new TextDecoder().decode(await call("GET", `/installation-app-service/${market}/blockSet/version/${id}/attachments/${attachment}`))).toBe("guide");
 expect(new TextDecoder().decode(await call("GET", `/installation-app-service/${market}/blockSet/version/${id}/attachments/${attachment}/use-cookie-auth`))).toBe("guide");
 expect(await call("GET", `/installation-app-service/${market}/blockSet/${id}/block/versions/transform`)).toMatchObject({ id: "transform", kind: "pipeline" });
 expect(await call("POST", `/installation-app-service/${market}/mavenProductId/${product}/blockSetVersions?limit=1`, {})).toMatchObject({ versions: [{ versionId: id }] });
 expect(await call("GET", `/installation-app-service/${market}/product/list`)).toMatchObject({ products: [{ productId: product, versionId: id }] });
 expect(await call("GET", `/installation-app-service/${market}/product/${product}/list`)).toMatchObject({ versions: [{ versionId: id }] });
 expect(await call("GET", `/installation-app-service/${market}/product/tracked-by-apollo/list`)).toEqual({ versions: [{ productId: product, versionId: id }] });
});

test("installable views, batches, presets, metadata and deprecation reflect writes", async () => {
 const { market, id, product } = await setup();
 const first = await call("GET", `/installation-app-service/installable/${market}/blockSet/version/${id}`);
 expect(first.shapes.outputShapes.result.kind).toBe("dataset");
 expect(await call("POST", `/installation-app-service/installable/${market}/blockSet/version/batchGet`, { blockSetVersionIds: [id, "missing"] })).toMatchObject({ responses: { [id]: { versionId: id } } });
 expect(await call("GET", `/installation-app-service/installable/${market}/blockSet/${id}/block/versions/transform`)).toMatchObject({ versionId: "transform" });
 expect(await call("POST", `/installation-app-service/installable/${market}/block/versions/batchGet`, { blockVersions: ["transform", "missing"] })).toMatchObject({ responses: { transform: { kind: "pipeline" } } });
 expect(await call("GET", `/installation-app-service/installable/v2/${market}/blockSet/version/${id}`)).toMatchObject({ metadata: { id: product }, shapes: { inputShapes: { source: { kind: "dataset" } } } });
 expect(await call("GET", `/installation-app-service/installable/v2/${market}/blockSet/version/${id}/metadata`)).toMatchObject({ id: product, versionId: id });
 expect(await call("GET", `/installation-app-service/installable/v2/${market}/blockSet/version/${id}/shapes/roots`)).toMatchObject({ rootShapes: { result: { kind: "dataset" } } });
 expect(
  await call(
   "POST",
   `/installation-app-service/installable/v2/${market}/blockSet/version/${id}/resolve-presets`,
   { presets: { source: { rid: "input" }, unknown: 1 } },
  ),
 ).toEqual({
  resolvedPresets: { source: { rid: "input" } },
  presets: { source: { rid: "input" } },
  inputShapes: { source: { id: "source", kind: "dataset", metadata: {} } },
 });
 expect(
  await call("POST", `/installation-app-service/installable/v2/${market}/blockSet/version/${id}/resolve-presets`, {
   targetInstallLocation: { ontologyRid: "ontology-example" },
  }),
 ).toMatchObject({ resolvedPresets: {} });
 expect(await call("GET", `/installation-app-service/installable/${market}/mavenProductId/${product}/version/1.2.3/productMetadata`)).toMatchObject({ metadata: { productVersionId: id, displayVersion: "1.2.3" } });
 expect(await call("POST", `/installation-app-service/installable/${market}/blockSet/version/${id}/deprecationStatus`, "DEPRECATED")).toEqual({ deprecationStatus: "deprecated" });
 expect((await call("GET", `/installation-app-service/installable/v2/${market}/blockSet/version/${id}/metadata`)).tagsV2.PRODUCT_STATUS).toEqual(["deprecated"]);
 expect((await call("GET", `/installation-app-service/${market}/product/list?deprecationStatus=deprecated`)).products).toHaveLength(1);
 expect(await call("POST", `/installation-app-service/installable/${market}/blockSet/version/${id}/deprecationStatus`, "NOT_DEPRECATED")).toEqual({ deprecationStatus: "notDeprecated" });
});

test("deprecation affects only the selected version and remains reversible", async () => {
 const { market, id, product } = await setup();
 const second = await call("POST", `/block-sets/v2/${market}/version`, { startingVersion: { startingVersion: id } });
 await call("PUT", `/block-sets/v2/pending/version/${second.blockSetVersionId}/metadata`, { version: "2.0.0" });
 await call("POST", `/block-sets/v2/pending/version/${second.blockSetVersionId}/finalize`, {});
 const statusPath = `/installation-app-service/installable/${market}/blockSet/version/${id}/deprecationStatus`;
 await call("POST", statusPath, "DEPRECATED");
 const deprecated = await call("GET", `/installation-app-service/${market}/product/list?deprecationStatus=DEPRECATED`);
 expect(deprecated.products.map((entry: { versionId: string }) => entry.versionId)).toEqual([id]);
 const active = await call("GET", `/installation-app-service/${market}/product/list?deprecationStatus=NOT_DEPRECATED`);
 expect(active.products.map((entry: { versionId: string }) => entry.versionId)).toEqual([second.blockSetVersionId]);
 expect((await call("GET", `/installation-app-service/${market}/product/${product}/list`)).products).toHaveLength(2);
 await call("POST", statusPath, "NOT_DEPRECATED");
 expect((await call("GET", `/installation-app-service/${market}/product/list?deprecationStatus=DEPRECATED`)).products).toEqual([]);
 expect((await call("GET", `/installation-app-service/${market}/product/list?deprecationStatus=NOT_DEPRECATED`)).products).toHaveLength(2);
});

test("block versions committed through the block service resolve through the installable batch", async () => {
 const { market, id } = await setup();
 const created = await call("POST", `/blocks/block-${crypto.randomUUID()}`, { block: { configuration: { mode: "fast" }, inputs: ["in-a"], outputs: ["out-a"] } });
 expect((await call("POST", `/installation-app-service/installable/${market}/block/versions/batchGet`, { blockVersions: [created.blockVersionId] })).responses).toEqual({});
 await call("POST", `/blocks/versions/${created.blockVersionId}/commit-data`);
 const batch = await call("POST", `/installation-app-service/installable/${market}/block/versions/batchGet`, { blockVersions: [created.blockVersionId] });
 expect(batch.responses[created.blockVersionId]).toMatchObject({ id: created.blockId, version: "1", internal: { blockV1: { configuration: { mode: "fast" }, inputs: [{ id: "in-a" }], outputs: [{ id: "out-a" }] } } });
 expect(await call("GET", `/installation-app-service/installable/${market}/blockSet/${id}/block/versions/${created.blockVersionId}`)).toMatchObject({ blockVersionId: created.blockVersionId });
});

test("reference catalog exposes its actual documentation and changelog", async () => {
 const market = "ri.marketplace.main.marketplace.demo";
 const base = `/installation-app-service/${market}/blockSet/version/customer-orders-1`;
 expect(await call("GET", `${base}/documentation`)).toMatchObject({ markdownText: "Customers, products, orders and their relationships." });
 expect(await call("GET", `${base}/changelog`)).toMatchObject({ markdownText: "Initial demo product." });
});

test("block set diffs compute additions, removals and modifications from input", async () => {
 expect(await call("POST", "/installation-app-service/block-set-diff", { before: { same: 1, changed: 1, gone: true }, after: { same: 1, changed: 2, added: true } })).toEqual({ added: ["added"], removed: ["gone"], modified: ["changed"] });
 expect(await call("POST", "/installation-app-service/block-set-diff", { before: { same: { a: 1, b: 2 }, changed: 1 }, after: { same: { b: 2, a: 1 }, changed: 1 } })).toEqual({ added: [], removed: [], modified: [] });
 expect(await call("POST", "/installation-app-service/block-set-diff-from-empty", { blockSet: { one: 1, two: 2 } })).toEqual({ added: ["one", "two"], removed: [], modified: [] });
 expect(await call("POST", "/installation-app-service/block-set-diff-from-empty", { blockSet: { other: 3 } })).toEqual({ added: ["other"], removed: [], modified: [] });
});

 test("installable pagination, filters, missing versions and marketplace isolation", async () => {
 const { market, id, product } = await setup();
 const second = await call("POST", `/block-sets/v2/${market}/version`, { startingVersion: { startingVersion: id } });
 await call("PUT", `/block-sets/v2/pending/version/${second.blockSetVersionId}/metadata`, { trackedByApollo: false, version: "2.0.0" });
 await call("POST", `/block-sets/v2/pending/version/${second.blockSetVersionId}/finalize`, {});
 expect(await call("POST", "/installation-app-service/block-set-diff", { beforeVersionId: id, afterVersionId: second.blockSetVersionId })).toEqual({ added: [], removed: [], modified: ["version", "trackedByApollo"] });
 const storedDiff = await call("POST", "/installation-app-service/block-set-diff-from-empty", { afterVersionId: second.blockSetVersionId });
 expect(storedDiff).toMatchObject({ removed: [], modified: [] });
 expect(storedDiff.added).toContain("version");
 expect(storedDiff.added).toContain("blocks");
 expect((await call("GET", `/installation-app-service/installable/${market}/mavenProductId/${product}/version/2.0.0/productMetadata`)).metadata).toMatchObject({ productVersionId: second.blockSetVersionId, displayVersion: "2.0.0" });
 const firstPage = await call("POST", `/installation-app-service/${market}/blockSet/${product}?limit=1`, {});
 expect(firstPage.versions).toHaveLength(1);
 expect(firstPage.nextPageToken).toBe("1");
 const lastPage = await call("POST", `/installation-app-service/${market}/blockSet/${product}?limit=1`, { pageToken: firstPage.nextPageToken });
 expect(lastPage.versions).toMatchObject([{ versionId: second.blockSetVersionId, versionName: "2.0.0" }]);
 expect(lastPage.nextPageToken).toBeNull();
 expect((await call("GET", `/installation-app-service/${market}/product/tracked-by-apollo/list`)).versions).toHaveLength(1);
 const productPage = await call("GET", `/installation-app-service/${market}/product/${product}/list?limit=1`);
 expect(productPage.products.map((entry: { versionId: string }) => entry.versionId)).toEqual([id]);
 expect(productPage.nextPageToken).toBe("1");
 const nextProducts = await call("GET", `/installation-app-service/${market}/product/list?limit=1&pageToken=${productPage.nextPageToken}`);
 expect(nextProducts.products.map((entry: { versionId: string }) => entry.versionId)).toEqual([second.blockSetVersionId]);
 expect(nextProducts.nextPageToken).toBeNull();
 const mavenPage = await call("POST", `/installation-app-service/${market}/mavenProductId/${product}/blockSetVersions`, { limit: 1 });
 expect(mavenPage.versions).toEqual([{ versionId: id, versionName: "1.2.3" }]);
 expect(await call("POST", `/installation-app-service/${market}/mavenProductId/${product}/blockSetVersions`, { limit: 1, pageToken: mavenPage.nextPageToken })).toEqual({ versions: [{ versionId: second.blockSetVersionId, versionName: "2.0.0" }], nextPageToken: null });
 expect((await call("GET", "/installation-app-service/other-market/product/list")).products).toEqual([]);
 await call("POST", `/installation-app-service/installable/${market}/blockSet/version/${id}/deprecationStatus`, "DEPRECATED");
 expect((await call("GET", `/installation-app-service/${market}/product/list?deprecationStatus=DEPRECATED`)).products).toHaveLength(1);
 expect((await call("GET", `/installation-app-service/${market}/product/list?deprecationStatus=NOT_DEPRECATED`)).products).toHaveLength(1);
 expect((await call("POST", `/installation-app-service/${market}/blockSet/list`, { query: "absent-name" })).values).toEqual([]);
 const url = new URL(`http://localhost/marketplace/api/installation-app-service/other-market/blockSet/version/${id}`);
 const response = await dispatch(new Request(url), url, url.pathname);
 expect(response?.status).toBe(404);
 expect(await response?.json()).toMatchObject({ errorName: "MarketplaceProduct:VersionNotFound" });
 });

test("only a product's owner or an admin can deprecate its versions", async () => {
 const { market, id } = await setup();
 const mallory = await createUser({ username: `mk-${crypto.randomUUID().slice(0, 8)}` });
 const url = new URL(`http://localhost/marketplace/api/installation-app-service/installable/${market}/blockSet/version/${id}/deprecationStatus`);
 const response = await userContext.run({ id: mallory.id, username: mallory.username, displayName: "mallory", email: "", isAdmin: false }, () =>
  dispatch(new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: '"deprecated"' }), url, url.pathname));
 expect(response?.status).toBe(403);
 expect((await call("GET", `/installation-app-service/installable/v2/${market}/blockSet/version/${id}/metadata`)).tagsV2.PRODUCT_STATUS).toBeUndefined();
});

test("published versions resolve product metadata by version id", async () => {
 const { market, id } = await setup();
 expect(await call("GET", `/installation-app-service/installable/${market}/product/version/${id}/productMetadata`)).toMatchObject({ metadata: { productVersionId: id, displayVersion: "1.2.3", activeRecalls: {}, releaseChannels: [] } });
});

test("block set blocks carry the version ids that the block batch accepts", async () => {
 const { market, id } = await setup();
 const { blockSet } = await call("GET", `/installation-app-service/${market}/blockSet/version/${id}`);
 const blockVersions = Object.values(blockSet.blocks as Record<string, { blockVersionId: string }>).map((item) => item.blockVersionId);
 expect(blockVersions).toEqual(["transform"]);
 const { responses } = await call("POST", `/installation-app-service/installable/${market}/block/versions/batchGet`, { blockVersions });
 expect(Object.keys(responses)).toEqual(["transform"]);
});
