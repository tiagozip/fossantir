import { expect, test } from "bun:test";
import eddie from "../services/eddie";
import { aiFdeMarketplacePublish as service } from "../services/marketplace-publish";
import blocks from "../services/marketplace-blocks";
const call = async (handler: typeof service, method: string, path: string, body: unknown = {}) => {
 const url = new URL(path, "http://localhost");
 const response = await handler.handle({path, method, url, req: new Request(url, {method}), body: async () => body});
 if (!response?.ok) throw new Error(`${method} ${path}: ${await response?.text()}`);
 return response.json();
};
test("check and publish the current pipeline snapshot as a persisted block version", async () => {
 const created = await call(eddie, "POST", "/eddie/api/pipelines-v2/create", {name: "publish block"});
 const rid = created.pipeline.rid, sandbox = created.pipeline.sandboxes[0].id;
 expect(await call(service, "PUT", `/ai-fde/api/marketplace/check-publishable-to-marketplace/${rid}/${sandbox}`, {pipeline: {transforms: [], targets: []}})).toEqual({type: "publishable", publishable: {}});
 expect(await call(service, "PUT", `/ai-fde/api/marketplace/check-publishable-to-edge-marketplace/${rid}/${sandbox}`, {pipeline: {transforms: [{id: "bad", transformId: "missing", arguments: {}}], targets: []}})).toMatchObject({type: "notPublishable"});
 const legacy = await call(service, "POST", `/ai-fde/api/marketplace/publish-pipeline/${rid}`, {sandboxId: sandbox, blockId: `${rid}.legacy`});
 const v2 = await call(service, "POST", `/ai-fde/api/marketplace/publish-pipeline-v2/${rid}`, {sandboxId: sandbox, blockId: `${rid}.v2`});
 expect(legacy).toMatchObject({blockId: `${rid}.legacy`, blockVersion: 1, status: "PENDING"});
 expect(v2).toMatchObject({blockId: `${rid}.v2`, blockVersion: 1, status: "PENDING"});
 expect(legacy.blockVersionId).not.toBe(v2.blockVersionId);
 expect(await call(blocks, "GET", `/marketplace/api/blocks/versions/${v2.blockVersionId}`)).toMatchObject({blockVersionId: v2.blockVersionId, block: {pipelineRid: rid, sandboxId: sandbox}});
 expect(await call(service, "PUT", `/ai-fde/api/marketplace/check-publishable-to-edge-marketplace/${rid}/${sandbox}`, {pipeline: {transforms: [], targets: []}})).toEqual({type: "publishable", publishable: {}});
});
