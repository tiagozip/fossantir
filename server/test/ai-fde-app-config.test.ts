import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { flushAppConfigs } from "../lib/app-config-store";
import { fallbackUser, userContext } from "../lib/current-user";
import { enrollmentRid } from "../lib/workspace-settings-store";
import { pace, pgl } from "../services/ai-fde-app-config";
import type { Service } from "../router";

const pacePaths = [
	"/ai-fde/api/application/configs/custom/appconfig-mt-pace-config/document",
	"/ai-fde/api/application/configs/custom/appconfig-mt-pace-config/document/{id}",
	"/ai-fde/api/application/configs/custom/appconfig-mt-pace-config/document/{id}/{version}",
	"/ai-fde/api/application/configs/custom/appconfig-mt-pace-config/document/{id}/history",
	"/ai-fde/api/application/configs/custom/appconfig-mt-pace-config/document/full",
	"/ai-fde/api/application/configs/custom/appconfig-mt-pace-config/document/history",
	"/ai-fde/api/application/configs/custom/appconfig-mt-pace-config/document/load",
	"/ai-fde/api/application/configs/custom/appconfig-mt-pace-config/import-marketplace-payload",
	"/ai-fde/api/application/configs/custom/appconfig-mt-pace-config/reset",
	"/ai-fde/api/application/configs/custom/appconfig-mt-pace-config/type/schema",
	"/ai-fde/api/application/configs/custom/appconfig-mt-pace-config/type/schema/scope",
	"/ai-fde/api/application/configs/custom/appconfig-mt-pace-config/validate",
	"/ai-fde/api/application/configs/custom/appconfig-mt-pace-config/validate-content",
	"/ai-fde/api/application/configs/custom/appconfig-mt-pace-config/write",
];

const pglPaths = [
	"/ai-fde/api/application/configs/custom/appconfig-mt-pgl-config/document",
	"/ai-fde/api/application/configs/custom/appconfig-mt-pgl-config/document/{id}",
	"/ai-fde/api/application/configs/custom/appconfig-mt-pgl-config/document/{id}/{version}",
	"/ai-fde/api/application/configs/custom/appconfig-mt-pgl-config/document/{id}/history",
	"/ai-fde/api/application/configs/custom/appconfig-mt-pgl-config/document/full",
	"/ai-fde/api/application/configs/custom/appconfig-mt-pgl-config/document/history",
	"/ai-fde/api/application/configs/custom/appconfig-mt-pgl-config/document/load",
	"/ai-fde/api/application/configs/custom/appconfig-mt-pgl-config/import-marketplace-payload",
	"/ai-fde/api/application/configs/custom/appconfig-mt-pgl-config/reset",
	"/ai-fde/api/application/configs/custom/appconfig-mt-pgl-config/type/schema",
	"/ai-fde/api/application/configs/custom/appconfig-mt-pgl-config/type/schema/scope",
	"/ai-fde/api/application/configs/custom/appconfig-mt-pgl-config/validate",
	"/ai-fde/api/application/configs/custom/appconfig-mt-pgl-config/validate-content",
	"/ai-fde/api/application/configs/custom/appconfig-mt-pgl-config/write",
];

const caller =
	(svc: Service) =>
	async (action: string, method: string, payload: unknown = {}, status = 200) => {
		const url = new URL(`${svc.prefix}/${action}`, "http://localhost:7648");
		const response = await svc.handle({
			req: new Request(url, { method }),
			url,
			path: url.pathname,
			method,
			body: async () => payload,
		});
		expect(response?.status).toBe(status);
		return response?.json();
	};

const verifyScopedConfig = async (svc: Service, slug: string) => {
	const call = caller(svc);
	const id = `ri.appconfig..${slug}.contract-${crypto.randomUUID()}`;
	const second = `ri.appconfig..${slug}.other-${crypto.randomUUID()}`;
	const create = (content: unknown, version?: number) => ({
		intent: { type: "updateDocument", updateDocument: id },
		writePayload: {
			content,
			metadata: {
				message: "saved",
				...(version ? { ifLatestVersion: version } : {}),
			},
		},
	});
	expect(await call("type/schema/scope", "GET")).toBe("ENROLLMENT");
	expect((await call("type/schema", "GET")).type).toBe("object");
	expect((await call(`document/${id}`, "GET")).content).toBeUndefined();
	expect(
		(await call("write", "PUT", create({ enabled: true, limit: 2 }))).history
			.version,
	).toBe(1);
	expect(
		(await call("write", "PUT", create({ enabled: false, limit: 5 }, 1)))
			.history.version,
	).toBe(2);
	expect(
		(await call("write", "PUT", create({ limit: 8 }, 1), 409)).errorName,
	).toBe("ApplicationConfig:VersionMismatch");
	expect((await call(`document/${id}`, "GET")).content.limit).toBe(5);
	expect((await call(`document/${id}/1`, "GET")).content.limit).toBe(2);
	expect((await call(`document/${id}/999`, "GET", {}, 404)).errorName).toBe(
		"ApplicationConfig:DocumentNotFound",
	);
	const firstHistory = await call(`document/${id}/history?pageSize=1`, "GET");
	expect(firstHistory.history[0].history.version).toBe(2);
	expect(firstHistory.pagingToken).toBe("2");
	expect(
		(
			await call(
				`document/${id}/history?startingAfterVersion=${firstHistory.pagingToken}`,
				"GET",
			)
		).history[0].history.version,
	).toBe(1);
	expect(
		(await call("document/load", "PUT", { documentId: id, version: 1 })).content
			.enabled,
	).toBe(true);
	const bodyHistory = await call("document/history", "PUT", {
		documentId: id,
		pageSize: 1,
	});
	expect(bodyHistory.history[0].history.version).toBe(2);
	expect(
		(
			await call("document/history", "PUT", {
				documentId: id,
				pageSize: 1,
				startingAfterVersion: bodyHistory.pagingToken,
			})
		).history[0].history.version,
	).toBe(1);
	expect((await call("validate", "PUT", { content: { limit: 5 } })).valid).toBe(
		true,
	);
	expect((await call("validate", "PUT", { content: [] })).valid).toBe(false);
	expect(
		(await call("validate-content", "PUT", { content: "bad" })).errors[0].path,
	).toBe("$");
	expect((await call("validate-content", "PUT", { content: {} })).valid).toBe(
		true,
	);
	expect(
		(
			await call("import-marketplace-payload", "PUT", {
				documentId: second,
				payload: { content: { from: "marketplace" } },
			})
		).history.version,
	).toBe(1);
	const listed = await call("document?pageSize=1", "PUT");
	expect(listed.documents.length).toBe(1);
	expect(listed.pagingToken).toBeDefined();
	const next = await call(
		`document?pageSize=1&pagingToken=${listed.pagingToken}`,
		"PUT",
	);
	expect(next.documents[0].locator.documentId).not.toBe(
		listed.documents[0].locator.documentId,
	);
	const full = await call("document/full", "PUT");
	expect(
		full.documents.find(
			(document: { locator: { documentId: string } }) =>
				document.locator.documentId === id,
		).content.limit,
	).toBe(5);
	expect(
		(
			await call("document/load", "PUT", {
				documentId: second,
				scope: { type: "enrollment", enrollment: `${enrollmentRid}-other` },
			})
		).content,
	).toBeUndefined();
	await userContext.run({ ...fallbackUser, isAdmin: false }, async () => {
		expect(
			(await call("document/load", "PUT", { documentId: id })).metadata
				.permissions,
		).toEqual(["READ"]);
		await call("write", "PUT", create({}), 403);
		await call("reset", "PUT", { documentId: id }, 403);
	});
	expect(
		(await call("reset", "PUT", { documentId: id })).documents,
	).not.toContain(id);
	expect(
		(await call("document/load", "PUT", { documentId: second })).content.from,
	).toBe("marketplace");
	await flushAppConfigs();
	const persisted = await kvGet<Record<string, { content: unknown }[]>>(
		"app-config",
		"documents",
	);
	expect(
		persisted?.[`${svc.name}|enrollment:${enrollmentRid}|${second}`]?.[0]
			?.content,
	).toEqual({ from: "marketplace" });
	await call("reset", "PUT", { documentId: second });
	const concurrencyId = `ri.appconfig..${slug}.concurrent-${crypto.randomUUID()}`;
	const racePayload = {
		intent: { updateDocument: concurrencyId },
		writePayload: { content: { count: 1 }, metadata: {} },
	};
	await call("write", "PUT", racePayload);
	const url = new URL(`${svc.prefix}/write`, "http://localhost:7648");
	const competing = {
		...racePayload,
		writePayload: { content: { count: 2 }, metadata: { ifLatestVersion: 1 } },
	};
	const invoke = () => svc.handle({
		req: new Request(url, { method: "PUT" }),
		url,
		path: url.pathname,
		method: "PUT",
		body: async () => competing,
	});
	const results = await Promise.all([invoke(), invoke()]);
	expect(results.map((result) => result?.status).sort()).toEqual([200, 409]);
	expect((await call(`document/${concurrencyId}/history`, "GET")).history).toHaveLength(2);
	await call("reset", "PUT", { documentId: concurrencyId });
};

test("pace config versions, lists, imports, validates and resets persisted documents", async () => {
	expect(pacePaths.length).toBe(14);
	await verifyScopedConfig(pace, "pace");
});

test("pgl config versions, lists, imports, validates and resets persisted documents", async () => {
	expect(pglPaths.length).toBe(14);
	await verifyScopedConfig(pgl, "pgl");
});

test("router dispatch reaches the scoped pgl config service", async () => {
	const { dispatch, loadServices } = await import("../router");
	await loadServices();
	const id = `ri.appconfig..pgl.routed-${crypto.randomUUID()}`;
	const base = "/ai-fde/api/application/configs/custom/appconfig-mt-pgl-config";
	const send = async (path: string, method: string, body?: unknown) => {
		const url = new URL(path, "http://localhost:7648");
		return dispatch(
			new Request(url, {
				method,
				headers: { "content-type": "application/json" },
				body: body === undefined ? undefined : JSON.stringify(body),
			}),
			url,
			url.pathname,
		);
	};
	const written = await send(`${base}/write`, "PUT", {
		intent: { updateDocument: id },
		writePayload: { content: { routed: true }, metadata: { message: "r" } },
	});
	expect(written?.status).toBe(200);
	const read = await send(`${base}/document/${id}`, "GET");
	expect(read?.status).toBe(200);
	expect((await read?.json())?.content).toEqual({ routed: true });
	await send(`${base}/reset`, "PUT", { documentId: id });
});
