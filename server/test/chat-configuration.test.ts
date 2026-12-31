import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";
import { testConfig } from "./_app-config-contract";

testConfig(
	"/application/configs/custom/appconfig-chat-config",
	"ri.appconfig..chat.config",
	{
		validServerRealmMapping: { local: "realm-a" },
		translationBlocklistRegexes: [{ regex: "secret" }],
	},
);

beforeAll(loadServices);

const call = async (path: string, input?: unknown) => {
	const url = new URL(`/ai-fde/api${path}`, "http://localhost");
	const req = new Request(url, input === undefined ? undefined : {
		method: "PUT",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(input),
	});
	const response = await dispatch(req, url, url.pathname);
	if (!response) throw new Error(`unhandled ${req.method} ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};

test("chat configuration schema rejects incorrectly typed fields", async () => {
	expect(await call("/application/configs/custom/appconfig-chat-config/type/schema")).toMatchObject({
		type: "object",
		properties: {
			validServerRealmMapping: { type: "object" },
			translationBlocklistRegexes: { type: "array" },
		},
	});
	expect(await call("/application/configs/custom/appconfig-chat-config/type/schema/scope")).toBe("NAMESPACE");
	expect(await call("/application/configs/custom/appconfig-chat-config/validate-content", {
		validServerRealmMapping: [], translationBlocklistRegexes: {},
	})).toEqual({
		valid: false,
		errors: [
			"validServerRealmMapping must be an object",
			"translationBlocklistRegexes must be an array",
		],
	});
	expect(await call("/application/configs/custom/appconfig-chat-config/validate", {
		writePayload: { content: { validServerRealmMapping: {} } },
	})).toEqual({ valid: true, errors: [] });
});

test("routed chat configuration import and reset retain the original revision", async () => {
	const documentId = `ri.appconfig..chat.test-${crypto.randomUUID()}`;
	const scope = { type: "namespace", namespace: `chat-test-${crypto.randomUUID()}` };
	const target = { documentId, scope };
	const content = { validServerRealmMapping: { local: "realm-a" } };
	const importedContent = { validServerRealmMapping: { local: "realm-b" } };
	const documentPath = `/application/configs/custom/appconfig-chat-config/document/${documentId}`;
	const first = await call("/application/configs/custom/appconfig-chat-config/write", {
		scope,
		intent: { type: "createDocument", createDocument: documentId },
		writePayload: { content, metadata: { message: "original" } },
	});
	const version = first.history.version;
	expect(version).toBe(1);
	expect((await call("/application/configs/custom/appconfig-chat-config/document", { scope })).documents).toContainEqual(
		expect.objectContaining({ locator: { documentId, scopeId: scope, version } }),
	);
	expect((await call("/application/configs/custom/appconfig-chat-config/document/full", { scope })).documents).toContainEqual(
		expect.objectContaining({ documentId, content }),
	);
	expect((await call("/application/configs/custom/appconfig-chat-config/import-marketplace-payload", {
		...target, content: importedContent, metadata: { message: "marketplace" },
	})).history.version).toBe(version + 1);
	expect((await call(documentPath)).content).toEqual(importedContent);
	expect((await call("/application/configs/custom/appconfig-chat-config/document/load", target)).content).toEqual(importedContent);
	expect((await call("/application/configs/custom/appconfig-chat-config/reset", target)).history.version).toBe(version + 2);
	expect((await call(documentPath)).content).toEqual({});
	expect((await call(`/application/configs/custom/appconfig-chat-config/document/${documentId}/${version}`)).content).toEqual(content);
	expect((await call(`/application/configs/custom/appconfig-chat-config/document/${documentId}/history?pageSize=2`)).history).toMatchObject([
		{ history: { version: version + 2 } },
		{ history: { version: version + 1, message: "marketplace" } },
	]);
	expect((await call("/application/configs/custom/appconfig-chat-config/document/history", {
		...target, startingAfterVersion: version + 1, pageSize: 1,
	})).history).toMatchObject([{ history: { version, message: "original" } }]);
});
