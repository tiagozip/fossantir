import { expect, test } from "bun:test";
import { kvGet, migrate } from "../db";
import type { Ctx } from "../router";

await migrate();
const sync = (await import("../services/time-series-sync")).default;
const prefix = "/time-series-catalog/api/v3/syncs";
const call = async (method: string, path: string, body?: unknown) => {
 const url = new URL(`http://localhost${prefix}${path}`);
 const response = await sync.handle({method, path: url.pathname, url, req: new Request(url, {method}), body: async () => body} as Ctx);
 if (!response) throw new Error(`unhandled ${method} ${path}`);
 return response;
};

test("sync lookup operations read back persisted updates and runs", async () => {
 const allocated = await (await call("GET", "/preallocate")).json();
 expect(allocated).toStartWith("ri.time-series-catalog.main.sync.");
 const created = await (await call("POST", "/create-preallocated", {syncId: allocated, name: "meter sync"})).json();
 expect(created.syncId).toBe(allocated);
 const updated = await (await call("PUT", `/${allocated}`, {type: "dataset", dataset: {updateInputs: {type: "replace", replace: {type: "onDemand", onDemand: []}}, isScheduleEnabled: true}})).json();
 expect(updated.version).toBe(2);
 expect((await (await call("GET", `/${allocated}/version/1`)).json()).configuration).toBeNull();
 expect((await (await call("GET", `/${allocated}/latest`)).json()).configuration.dataset.isScheduleEnabled).toBe(true);
 expect((await (await call("GET", `/${allocated}/version/2`)).json()).name).toBe("meter sync");
 expect(await (await call("POST", "/latest/batch", [allocated])).json()).toMatchObject({syncs: {[allocated]: {version: 2}}});
 expect((await call("POST", `/${allocated}/allow-overwrite`, {reason: "replace"})).status).toBe(204);
 const persisted = await kvGet<{syncs: Record<string, {overwritePolicy: unknown}>}>("time-series-sync", "state");
 expect(persisted?.syncs[allocated].overwritePolicy).toEqual({reason: "replace"});
 const run = await (await call("POST", `/${allocated}/runs/create`, {})).json();
 expect(run.status.type).toBe("failed");
 expect((await (await call("GET", `/${allocated}/runs/${run.id}`)).json()).id).toBe(run.id);
 expect((await (await call("GET", `/${allocated}/runs/latest`)).json()).id).toBe(run.id);
});

test("allowed sync types are derived from the requested dataset", async () => {
 expect(await (await call("GET", "/allowedSyncTypes")).json()).toEqual(["dataset", "streaming"]);
 expect(await (await call("GET", "/allowedSyncTypes/ri.example.dataset.input")).json()).toEqual({allowedSyncInputs: ["ON_DEMAND"]});
});
