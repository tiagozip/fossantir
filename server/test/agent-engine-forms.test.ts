import { expect, test } from "bun:test";
import { registerExtraSeed } from "../lib/seed-extra";
import agentEngine from "../services/agent-engine";
import fforms from "../services/fforms";

registerExtraSeed();
const call = async (method: string, path: string, value?: unknown) => {
 const url = new URL(`http://localhost${path}`);
 const svc = path.startsWith("/agent-engine/") ? agentEngine : fforms;
 const response = await svc.handle({path, url, method, req: new Request(url, {method}), body: async () => value ?? {}});
 if (!response) throw new Error(`unhandled ${method} ${path}`);
 const text = await response.text();
 return {status: response.status, data: text ? JSON.parse(text) : undefined};
};

test("agent engine form definition routes reuse the forms store", async () => {
 const customers = {type: "objectType", objectType: {objectTypeId: "customers"}};
 const created = await call("POST", "/fforms-server/api/forms/v1/create", {origin: customers, name: "Agent routed form"});
 expect(created.status).toBe(200);
 const id = created.data.formId;
 const root = `/agent-engine/api/definitions/v1`;
 const sheet = {name: "Updated sheet", fields: [{uri: "email", name: "Email", type: "Text"}], sheets: []};
 expect((await call("PUT", `${root}/${id}/1`, {sheetConfig: {sheetConfigVersion: "V1", sheet}})).status).toBe(204);
 const read = await call("GET", `${root}/${id}/1/V1`);
 expect(read.status).toBe(200);
 expect(read.data.definition.sheetConfig.sheet).toEqual(sheet);
 const orders = {type: "objectType", objectType: {objectTypeId: "orders"}};
 expect((await call("PUT", `${root}/origin/${id}/1`, {origin: orders})).status).toBe(204);
 expect((await call("GET", `${root}/${id}/1/V1`)).data.definition.metadata.origin).toEqual(orders);
 expect((await call("PUT", `${root}/versionName/${id}/1`, {versionName: "Renamed version"})).status).toBe(204);
 const metadata = await call("GET", `/fforms-server/api/metadata/v1/${id}`);
 expect(metadata.data[0].metadata.versionMetadata.versionName).toBe("Renamed version");
 expect((await call("GET", `${root}/${id}/99/V1`)).status).toBe(404);
});
