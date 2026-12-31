import { expect, test } from "bun:test";
import service from "../services/ai-fde-maverick-config";
import { org } from "../lib/store";
import { fallbackUser, userContext } from "../lib/current-user";

const base =
	"/ai-fde/api/application/configs/custom/appconfig-maverick-mt-config";
const scope = { type: "organization", organization: org.rid };
const call = async (method: string, suffix: string, input: unknown = {}) => {
	const url = new URL(
		`${suffix.startsWith("/application/") ? "/ai-fde/api" : base}${suffix}`,
		"http://localhost",
	);
	const response = await service.handle({
		path: url.pathname,
		method,
		url,
		req: new Request(url, { method }),
		body: async () => input,
	});
	if (!response) throw new Error(`Unhandled ${method} ${suffix}`);
	return response;
};
const read = async (method: string, suffix: string, input: unknown = {}) => {
	const response = await call(method, suffix, input);
	expect(response.status).toBe(200);
	return response.json();
};

test("maverick documents write, list, load, paginate, import and reset shared app-config state", async () => {
	const paths = {
		list: "/application/configs/custom/appconfig-maverick-mt-config/document",
		full: "/application/configs/custom/appconfig-maverick-mt-config/document/full",
		load: "/application/configs/custom/appconfig-maverick-mt-config/document/load",
		history: "/application/configs/custom/appconfig-maverick-mt-config/document/history",
		import:
			"/application/configs/custom/appconfig-maverick-mt-config/import-marketplace-payload",
		reset: "/application/configs/custom/appconfig-maverick-mt-config/reset",
		schema: "/application/configs/custom/appconfig-maverick-mt-config/type/schema",
		scope:
			"/application/configs/custom/appconfig-maverick-mt-config/type/schema/scope",
		write: "/application/configs/custom/appconfig-maverick-mt-config/write",
	};
	const id = `test-${crypto.randomUUID()}`;
	const write = (value: number, version?: number) =>
		read("PUT", paths.write, {
			scope,
			intent: { type: "updateDocument", updateDocument: id },
			writePayload: {
				content: { maxItems: value },
				metadata: {
					message: `version-${value}`,
					...(version ? { ifLatestVersion: version } : {}),
				},
			},
		});
	expect((await write(1)).history.version).toBe(1);
	expect((await write(2, 1)).history.version).toBe(2);
	expect(
		(
			await call("PUT", "/write", {
				scope,
				intent: { updateDocument: id },
				writePayload: { content: {}, metadata: { ifLatestVersion: 1 } },
			})
		).status,
	).toBe(409);
	expect(
		(
			await read(
				"GET",
				`/application/configs/custom/appconfig-maverick-mt-config/document/${id}`,
			)
		).content,
	).toEqual({
		maxItems: 2,
	});
	expect(
		(
			await read(
				"GET",
				`/application/configs/custom/appconfig-maverick-mt-config/document/${id}/1`,
			)
		).content,
	).toEqual({
		maxItems: 1,
	});
	expect((await call("GET", `/document/${id}/999`)).status).toBe(404);
	expect(
		(await read("PUT", paths.load, { scope, documentId: id, version: 1 }))
			.content.maxItems,
	).toBe(1);
	const listed = await read("PUT", paths.list, { scope });
	expect(
		listed.documents.some(
			(item: { locator: { documentId: string } }) =>
				item.locator.documentId === id,
		),
	).toBe(true);
	const full = await read("PUT", `${paths.full}?pageSize=100`, { scope });
	expect(
		full.documents.find(
			(item: { documentId: string }) => item.documentId === id,
		).content.maxItems,
	).toBe(2);
	const first = await read(
		"GET",
		`/application/configs/custom/appconfig-maverick-mt-config/document/${id}/history?pageSize=1`,
	);
	expect(
		first.history.map(
			(item: { history: { version: number } }) => item.history.version,
		),
	).toEqual([2]);
	expect(first.pagingToken).toBe("2");
	const second = await read("PUT", paths.history, {
		scope,
		documentId: id,
		startingAfterVersion: 2,
		pageSize: 1,
	});
	expect(second.history[0].history.message).toBe("version-1");
	expect(await read("GET", paths.scope)).toBe("ORGANIZATION");
	expect((await read("GET", paths.schema)).properties).toHaveProperty(
		"maxItems",
	);
	const imported = await read("PUT", paths.import, {
		scope,
		documentId: id,
		payload: { enabled: true },
	});
	expect(imported.history.version).toBe(3);
	expect((await read("GET", `/document/${id}`)).content).toEqual({
		enabled: true,
	});
	expect((await read("GET", paths.schema)).properties).toHaveProperty(
		"enabled",
	);
	expect((await read("GET", paths.schema)).properties).not.toHaveProperty(
		"maxItems",
	);
	const other = await read("PUT", paths.load, {
		documentId: id,
		scope: { type: "organization", organization: "other" },
	});
	expect(other.content).toBeUndefined();
	await userContext.run({ ...fallbackUser, isAdmin: false }, async () => {
		expect(
			(await call("PUT", paths.reset, { scope, documentId: id })).status,
		).toBe(403);
	});
	expect(await read("PUT", paths.reset, { scope, documentId: id })).toEqual({
		reset: true,
	});
	expect((await read("GET", `/document/${id}`)).content).toBeUndefined();
	expect((await read("GET", `/document/${id}/history`)).history).toEqual([]);
});

test("maverick validation computes errors from both content and write payload", async () => {
	for (const action of [
		"/application/configs/custom/appconfig-maverick-mt-config/validate",
		"/application/configs/custom/appconfig-maverick-mt-config/validate-content",
	]) {
		expect(await read("PUT", action, { content: { enabled: true } })).toEqual({
			valid: true,
			errors: [],
		});
		const invalid = await read("PUT", action, { content: [1] });
		expect(invalid.valid).toBe(false);
		expect(invalid.errors[0].path).toBe("content");
		expect(
			(
				await read("PUT", action, {
					writePayload: { content: { maxItems: 3 } },
				})
			).valid,
		).toBe(true);
	}
});
