import { expect, test } from "bun:test";
import { kvGet, kvSet } from "../db";
import { dispatch, loadServices } from "../router";

const request = async (method: string, path: string, body?: unknown) => {
 const url = new URL(`/hubble-server/api${path}`, "http://localhost");
 const response = await dispatch(new Request(url, { method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }) }), url, url.pathname);
 if (!response) throw new Error(`Unhandled ${method} ${path}`);
 return response;
};

test("section snapshots retain the first revision after updating the current version", async () => {
 await loadServices();
 const before = await (await request("GET", "/section-snapshots/snapshot/ping")).json();
 const snapshot = {objectId:"object-1", config:{title:"first"}};
 const created = await (await request("POST", "/section-snapshots/snapshot?parentRid=parent-1", snapshot)).json();
 expect(created.sectionSnapshot).toEqual(snapshot);
 expect(created.versionMetadata.version).toBe(1);
 const update = {objectId:"object-1", config:{title:"second"}};
 const updated = await (await request("PUT", `/section-snapshots/snapshot/${created.rid}`, update)).json();
 expect(updated.versionMetadata.version).toBe(2);
 const stored = await kvGet<Record<string, { parentRid: string; versions: unknown[] }>>("hubble", "section-snapshots");
 expect(stored?.[created.rid]).toMatchObject({ parentRid: "parent-1", versions: [snapshot, update] });
 expect(await (await request("GET", `/section-snapshots/snapshot/${created.rid}`)).json()).toEqual(updated);
 expect(await (await request("GET", `/section-snapshots/snapshot/${created.rid}/1`)).json()).toEqual(created);
 expect(await (await request("GET", `/section-snapshots/snapshot/${created.rid}/2`)).json()).toEqual(updated);
 expect((await request("GET", `/section-snapshots/snapshot/${created.rid}/3`)).status).toBe(404);
 const unknownVersion = await request("GET", `/section-snapshots/snapshot/${created.rid}/missing`);
 expect(unknownVersion.status).toBe(404);
 expect((await unknownVersion.json()).errorName).toBe("SectionSnapshotService:VersionNotFound");
 expect((await (await request("GET", "/section-snapshots/snapshot/ping")).json()).count).toBe(before.count + 1);
 if (stored) {
  delete stored[created.rid];
  await kvSet("hubble", "section-snapshots", stored);
 }
 expect((await (await request("GET", "/section-snapshots/snapshot/ping")).json()).count).toBe(before.count);
});
