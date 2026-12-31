import { beforeAll, expect, test } from "bun:test";
import { org } from "../lib/store";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const scope = { type: "organization", organization: org.rid };
const call = async (method: string, path: string, payload?: unknown) => {
	const url = new URL(path, "http://localhost");
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: payload === undefined ? undefined : JSON.stringify(payload),
	});
	const response = await dispatch(req, url, url.pathname);
	if (!response?.ok) throw new Error(`${method} ${path}: ${response?.status} ${await response?.text()}`);
	return response.json();
};

test("PolisConfigAppConfigService routes revision reads, histories, imports, schemas and validation", async () => {
	const id = `polis-${crypto.randomUUID()}`;
	const write = (content: unknown, version?: number) => call("PUT", "/ai-fde/api/application/configs/custom/appconfig-polis-config/write", {
		scope,
		intent: { updateDocument: id },
		writePayload: { content, metadata: { ifLatestVersion: version } },
	});
	expect((await write({ locations: ["first"] })).history.version).toBe(1);
	expect((await write({ locations: ["second"], enabled: true }, 1)).history.version).toBe(2);
	expect((await call("PUT", "/ai-fde/api/application/configs/custom/appconfig-polis-config/document/load", { scope, documentId: id })).content).toEqual({ locations: ["second"], enabled: true });
	expect((await call("GET", `/ai-fde/api/application/configs/custom/appconfig-polis-config/document/${id}`)).content.locations).toEqual(["second"]);
	expect((await call("GET", `/ai-fde/api/application/configs/custom/appconfig-polis-config/document/${id}/1`)).content).toEqual({ locations: ["first"] });
	const history = await call("GET", `/ai-fde/api/application/configs/custom/appconfig-polis-config/document/${id}/history`);
	expect(history.history.map((v: { history: { version: number } }) => v.history.version)).toEqual([2, 1]);
	const page = await call("PUT", "/ai-fde/api/application/configs/custom/appconfig-polis-config/document/history", { scope, documentId: id, pageSize: 1 });
	expect(page.history[0].history.version).toBe(2);
	expect(page.pagingToken).toBe("2");
	const earlier = await call("PUT", "/ai-fde/api/application/configs/custom/appconfig-polis-config/document/history", { scope, documentId: id, startingAfterVersion: 2 });
	expect(earlier.history.map((entry: { history: { version: number } }) => entry.history.version)).toEqual([1]);
	expect((await call("GET", `/ai-fde/api/application/configs/custom/appconfig-polis-config/document/${id}/history?startingAfterVersion=2`)).history).toEqual(earlier.history);
	const summaries = await call("PUT", "/ai-fde/api/application/configs/custom/appconfig-polis-config/document", { scope });
	expect(summaries.documents.some((v: { locator: { documentId: string } }) => v.locator.documentId === id)).toBe(true);
	const listing = await call("PUT", "/ai-fde/api/application/configs/custom/appconfig-polis-config/document/full", { scope });
	expect(listing.documents.find((v: { documentId: string }) => v.documentId === id).content).toEqual({ locations: ["second"], enabled: true });
	const schema = await call("GET", "/ai-fde/api/application/configs/custom/appconfig-polis-config/type/schema");
	expect(schema.properties.locations.type).toBe("array");
	expect(schema.properties.enabled.type).toBe("boolean");
	expect(await call("GET", "/ai-fde/api/application/configs/custom/appconfig-polis-config/type/schema/scope")).toBe("ORGANIZATION");
	const invalid = await call("PUT", "/ai-fde/api/application/configs/custom/appconfig-polis-config/validate", { writePayload: { content: null } });
	expect(invalid.valid).toBe(false);
	expect(invalid.errors).toContain("content must be an object");
	expect((await call("PUT", "/ai-fde/api/application/configs/custom/appconfig-polis-config/validate", { writePayload: { content: { locations: [] } } })).valid).toBe(true);
	expect((await call("PUT", "/ai-fde/api/application/configs/custom/appconfig-polis-config/validate-content", { locations: [] })).valid).toBe(true);
	expect((await call("PUT", "/ai-fde/api/application/configs/custom/appconfig-polis-config/validate-content", { content: "invalid" })).valid).toBe(false);
	const imported = await call("PUT", "/ai-fde/api/application/configs/custom/appconfig-polis-config/import-marketplace-payload", { scope, documentId: id, payload: { locations: ["imported"] } });
	expect(imported.history.version).toBe(3);
	expect((await call("PUT", "/ai-fde/api/application/configs/custom/appconfig-polis-config/document/load", { scope, documentId: id })).content.locations).toEqual(["imported"]);
	expect((await call("GET", `/ai-fde/api/application/configs/custom/appconfig-polis-config/document/${id}/2`)).content.locations).toEqual(["second"]);
	expect((await call("PUT", "/ai-fde/api/application/configs/custom/appconfig-polis-config/reset", { scope, documentId: id })).history.version).toBe(4);
	expect((await call("PUT", "/ai-fde/api/application/configs/custom/appconfig-polis-config/document/load", { scope, documentId: id })).content).toEqual({});
	expect((await call("GET", `/ai-fde/api/application/configs/custom/appconfig-polis-config/document/${id}/1`)).content).toEqual({ locations: ["first"] });
	expect((await call("PUT", "/ai-fde/api/application/configs/custom/appconfig-polis-config/document/load", { scope: { type: "organization", organization: "another-organization" }, documentId: id })).content).toBeUndefined();
});
