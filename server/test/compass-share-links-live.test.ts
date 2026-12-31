import { expect, test } from "bun:test";
import { kvGet } from "../db";
import compass from "../services/compass";

const call = async (path: string, data: unknown, method = "POST") => {
 const url = new URL(`http://localhost/compass/api${path}`);
 const res = await compass.handle({url, path: url.pathname, method, req: new Request(url, {method}), body: async () => data});
 if (!res) throw new Error(`unhandled ${path}`);
 expect(res.status).toBe(200);
 return res.json();
};

test("Compass share links reuse persisted links and update enabled state", async () => {
 const rid = "ri.compass.main.folder.proj-demo";
 const input = {forwardingPath: `/workspace/compass/view/${rid}`, enabled: true, grants: ["compass:read"], resource: rid};
 const created = await call(`/shares/links/${rid}`, input);
 expect(created.compassShareLink.resource).toBe(rid);
 const same = await call(`/shares/links/${rid}`, input);
 expect(same.linkId).toBe(created.linkId);
 const updated = await call(`/shares/links/${created.linkId}`, {...input, enabled: false, grants: ["compass:manage"]}, "PUT");
 expect(updated.compassShareLink.enabled).toBe(false);
 expect(updated.compassShareLink.grants).toEqual(["compass:manage"]);
 const existing = await call(`/shares/links/hasShareLink/${rid}`, undefined);
 expect(existing).toEqual(updated);
 const stored = await kvGet<Array<{linkId: string; compassShareLink: {enabled: boolean}}>>("share-link-service", "links");
 expect(stored?.find(link => link.linkId === created.linkId)?.compassShareLink.enabled).toBe(false);
 expect(await call("/shares/links/hasShareLink/ri.compass.main.folder.missing", undefined)).toBeNull();
});
