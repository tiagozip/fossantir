import { expect, test } from "bun:test";
import { fallbackUser, userContext } from "../lib/current-user";
import aiFde from "../services/ai-fde";

const call = async (path: string, method: string, body?: unknown) => {
	const url = new URL(`/ai-fde/api${path}`, "http://localhost");
	const response = await aiFde.handle({
		url,
		path: url.pathname,
		method,
		req: new Request(url, { method }),
		body: async () => body ?? {},
	});
	expect(response?.status).toBe(200);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

const scope = { type: "namespace", namespace: "ri.compass.main.folder.0" };

export const testConfig = (root: string, documentId: string, firstContent: Record<string, unknown>) => {
	test(`${documentId} supports every document operation with persisted revisions`, async () => {
		const schema = await (await call(`${root}/type/schema`, "GET")).json();
		expect(schema.type).toBe("object");
		expect(await (await call(`${root}/type/schema/scope`, "GET")).json()).toBe("NAMESPACE");

		const listedBefore = await (await call(`${root}/document`, "PUT", { scope })).json();
		expect(listedBefore.documents.some((entry: { locator: { documentId: string } }) => entry.locator.documentId === documentId)).toBe(true);

		const created = await (await call(`${root}/write`, "PUT", {
			scope,
			intent: { type: "createDocument", createDocument: documentId },
			writePayload: { content: firstContent, metadata: { message: "created" } },
		})).json();
		expect(created.history.version).toBeGreaterThan(0);

		const loaded = await (await call(`${root}/document/load`, "PUT", { documentId, scope })).json();
		expect(loaded.content).toEqual(firstContent);
		const version = loaded.metadata.locator.version;

		const legacyLatest = await (await call(`${root}/document/${encodeURIComponent(documentId)}`, "GET")).json();
		expect(legacyLatest.content).toEqual(firstContent);
		const legacyVersion = await (await call(`${root}/document/${encodeURIComponent(documentId)}/${version}`, "GET")).json();
		expect(legacyVersion.metadata.locator.version).toBe(version);

		const full = await (await call(`${root}/document/full?pageSize=1`, "PUT", { scope })).json();
		expect(full.documents[0].metadata.locator.documentId).toBe(documentId);
		const history = await (await call(`${root}/document/history`, "PUT", { documentId, scope, pageSize: 10 })).json();
		expect(history.history[0].history.message).toBe("created");
		const legacyHistory = await (await call(`${root}/document/${encodeURIComponent(documentId)}/history?pageSize=10`, "GET")).json();
		expect(legacyHistory.history[0].history.version).toBe(version);

		const validation = await (await call(`${root}/validate`, "PUT", { writePayload: { content: firstContent } })).json();
		expect(validation).toEqual({ valid: true, errors: [] });
		expect(await (await call(`${root}/validate`, "PUT", { content: [] })).json()).toEqual({ valid: false, errors: ["content must be an object"] });
		expect(await (await call(`${root}/validate-content`, "PUT", { content: firstContent })).json()).toEqual({ valid: true, errors: [] });
		const invalid = await (await call(`${root}/validate-content`, "PUT", { content: [] })).json();
		expect(invalid.valid).toBe(false);

		const imported = await (await call(`${root}/import-marketplace-payload`, "PUT", {
			documentId,
			scope,
			content: { ...firstContent, imported: true },
			metadata: { message: "marketplace" },
		})).json();
		expect(imported.history.version).toBe(version + 1);
		expect((await (await call(`${root}/document/load`, "PUT", { documentId, scope })).json()).content).toEqual({ ...firstContent, imported: true });
		const reset = await (await call(`${root}/reset`, "PUT", { documentId, scope, metadata: { message: "reset" } })).json();
		expect(reset.history.version).toBe(version + 2);
		const resetDocument = await (await call(`${root}/document/load`, "PUT", { documentId, scope })).json();
		expect(resetDocument.content).toEqual({});
		expect((await (await call(`${root}/document/${encodeURIComponent(documentId)}/${version}`, "GET")).json()).content).toEqual(firstContent);
		const isolated = await (await call(`${root}/document/load`, "PUT", { documentId, scope: { type: "namespace", namespace: "another-space" } })).json();
		expect(isolated.content).toBeUndefined();
		const page = await (await call(`${root}/document/history`, "PUT", { documentId, scope, pageSize: 1, startingAfterVersion: version + 2 })).json();
		expect(page.history[0].history.version).toBe(version + 1);
		expect(page.pagingToken).toBe(String(version + 1));

		const body = { scope, intent: { type: "updateDocument", updateDocument: documentId }, writePayload: { content: firstContent, metadata: { ifLatestVersion: version + 2 } } };
		const url = new URL(`/ai-fde/api${root}/write`, "http://localhost");
		const invoke = () => aiFde.handle({ path: url.pathname, url, method: "PUT", req: new Request(url, { method: "PUT" }), body: async () => body });
		const concurrent = await Promise.all([invoke(), invoke()]);
		expect(concurrent.map((response) => response?.status).sort()).toEqual([200, 409]);
		const denied = await userContext.run({ ...fallbackUser, isAdmin: false }, invoke);
		expect(denied?.status).toBe(403);
	});
};
