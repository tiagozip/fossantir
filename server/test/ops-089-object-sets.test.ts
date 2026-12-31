import { expect, test } from "bun:test";
import { registerExtraSeed } from "../lib/seed-extra";
import type { Ctx, Service } from "../router";
import objectSets from "../services/object-set-service";

registerExtraSeed();
const call = async (service: Service, method: string, path: string, payload: any = {}) => {
	const url = new URL(`http://localhost${path}`);
	const response = await service.handle({
		method,
		path,
		url,
		req: new Request(url, { method }),
		body: async () => payload,
	} satisfies Ctx);
	expect(response).toBeDefined();
	const text = await response!.text();
	return { status: response!.status, data: text ? JSON.parse(text) : null };
};
const base = "/object-set-service/api";
const orders = { type: "base", base: { objectTypeId: "orders" } };

 test("object set metadata, bulk loading, object loading, and deletion use stored data", async () => {
	const created = await call(objectSets, "POST", `${base}/objectSets`, { objectSet: orders });
	const rid = created.data.objectSetRid;
	const bulk = await call(objectSets, "PUT", `${base}/bulk/objectSets`, { objectSetRids: [rid] });
	expect(bulk.data.objectSets[rid]).toEqual(orders);
	expect(bulk.data.objectSetResponses[rid].objectSet.objectSet).toEqual(orders);
	const objectTypes = await call(objectSets, "PUT", `${base}/objectSets/objectTypes`, { objectSet: { type: "objectSetRid", objectSetRid: { objectSetRid: rid } } });
	expect(objectTypes.data.objectTypeIds).toContain("orders");
	const resultTypes = await call(objectSets, "PUT", `${base}/objectSets/resultTypes`, { objectSet: { type: "objectSetRid", objectSetRid: { objectSetRid: rid } } });
	expect(resultTypes.data.resultScope.objectTypeIds).toContain("orders");
	await call(objectSets, "DELETE", `${base}/objectSets/${encodeURIComponent(rid)}`);
	const after = await call(objectSets, "PUT", `${base}/bulk/objectSets`, { objectSetRids: [rid] });
	expect(after.data.objectSets[rid].static.objectRids).toEqual([]);
	expect(after.data.objectSetResponses[rid]).toBeNull();
 });
