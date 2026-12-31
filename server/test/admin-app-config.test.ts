import { expect, test } from "bun:test";
import service from "../services/admin-app-config";

const call = async (method: string, path: string, value: unknown = {}) => {
 const url = new URL(`http://localhost/ai-fde/api${path}`);
 const response = await service.handle({ req: new Request(url), url, path: url.pathname, method, body: async () => value });
 if (!response) throw new Error(`Unhandled ${path}`);
 expect(response.status).toBe(200);
 return response.json();
};

test("admin tile configuration merges persisted sources and discovers upstream buckets", async () => {
 const bucket = `tiles-${crypto.randomUUID()}`;
 const source = `source-${crypto.randomUUID()}`;
 expect(await call("PUT", "/admin/appconfig/add-tile-sources", { sources: { [source]: { title: "Local map", bucketName: bucket } }, authProfiles: { local: { type: "none" } }, s3Clients: { primary: { bucket } } })).toEqual({});
 const preview = await call("GET", "/admin/appconfig/preview-unscoped-to-scoped-mt-migration");
 expect(preview.mergedDocument.sources[source].title).toBe("Local map");
 expect(preview.mergedDocument.authProfiles.local.type).toBe("none");
 const result = await call("GET", "/admin/appconfig/all-s3-upstream-buckets");
 expect(result.buckets).toContain(bucket);
});
