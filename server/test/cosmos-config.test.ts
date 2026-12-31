import { expect, test } from "bun:test";
import aiFde from "../services/ai-fde";

const scope = { type: "namespace", namespace: `cosmos-${crypto.randomUUID()}` };
const id = `cosmos-${crypto.randomUUID()}`;
const call = async (method: string, path: string, payload: unknown = {}) => {
	const url = new URL(`/ai-fde/api${path}`, "http://localhost");
	const response = await aiFde.handle({ url, path: url.pathname, method, req: new Request(url, { method }), body: async () => payload });
	expect(response?.status).toBe(200);
	return response!.json();
};

test("Cosmos config reads persisted revisions, validates, paginates and resets", async () => {
	expect(await call("GET", "/application/configs/custom/appconfig-cosmos-config/type/schema/scope")).toBe("NAMESPACE");
	expect((await call("GET", "/application/configs/custom/appconfig-cosmos-config/type/schema")).type).toBe("object");
	for (const count of [3, 7]) {
		const result = await call("PUT", "/application/configs/custom/appconfig-cosmos-config/write", { scope, intent: { updateDocument: id }, writePayload: { content: { count }, metadata: { message: `count ${count}` } } });
		expect(result.history.version).toBe(count === 3 ? 1 : 2);
	}
	expect((await call("GET", `/application/configs/custom/appconfig-cosmos-config/document/${id}`)).content).toEqual({ count: 7 });
	expect((await call("GET", `/application/configs/custom/appconfig-cosmos-config/document/${id}/1`)).content).toEqual({ count: 3 });
	const history = await call("GET", `/application/configs/custom/appconfig-cosmos-config/document/${id}/history?pageSize=1`);
	expect(history.history[0].history.message).toBe("count 7");
	expect(history.pagingToken).toBe("2");
	expect((await call("PUT", "/application/configs/custom/appconfig-cosmos-config/document/history", { scope, documentId: id, startingAfterVersion: 2 })).history[0].history.version).toBe(1);
	expect((await call("PUT", "/application/configs/custom/appconfig-cosmos-config/document/load", { scope, documentId: id })).content.count).toBe(7);
	const listed = await call("PUT", "/application/configs/custom/appconfig-cosmos-config/document", { scope });
	expect(listed.documents.map((item: { locator: { documentId: string } }) => item.locator.documentId)).toContain(id);
	const full = await call("PUT", "/application/configs/custom/appconfig-cosmos-config/document/full", { scope });
	expect(full.documents.find((item: { documentId: string }) => item.documentId === id).content).toEqual({ count: 7 });
	expect((await call("PUT", "/application/configs/custom/appconfig-cosmos-config/validate", { writePayload: { content: { count: 7 } } })).valid).toBe(true);
	expect((await call("PUT", "/application/configs/custom/appconfig-cosmos-config/validate", { content: [] })).valid).toBe(false);
	expect((await call("PUT", "/application/configs/custom/appconfig-cosmos-config/validate-content", { count: 8 })).valid).toBe(true);
	expect((await call("PUT", "/application/configs/custom/appconfig-cosmos-config/validate-content", { content: [] })).valid).toBe(false);
	expect((await call("PUT", "/application/configs/custom/appconfig-cosmos-config/reset", { scope, documentId: id })).history.version).toBe(3);
	expect((await call("PUT", "/application/configs/custom/appconfig-cosmos-config/document/load", { scope, documentId: id })).content).toEqual({});
});
