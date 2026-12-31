import { expect, test } from "bun:test";
import { appConfigGaiaAiFde as service } from "../services/gfis";

const root =
	"/ai-fde/api/application/configs/custom/appconfig-gaia-mt-ns-config";
const documentId = `ri.appconfig..gaia.mt-ns.config.${crypto.randomUUID()}`;
const scope = {
	type: "namespace",
	namespace: "ri.compass.main.folder.gaia-test",
};
const covered = new Set<string>();
const call = async (path: string, method = "PUT", body: unknown = {}) => {
	const url = new URL(`http://localhost${path}`);
	const response = await service.handle({
		path: url.pathname,
		url,
		method,
		req: new Request(url, { method }),
		body: async () => body,
	});
	expect(response?.status).toBe(200);
	covered.add(
		`${method} ${url.pathname.replace(encodeURIComponent(documentId), "{documentId}").replace(/\/{documentId}\/1$/, "/{documentId}/{version}")}`,
	);
	return response?.json();
};

test("namespaced Gaia config writes revisions and serves document, full listing and paged history", async () => {
	const first = await call(`${root}/write`, "PUT", {
		scope,
		intent: { updateDocument: documentId },
		writePayload: {
			content: { dataOverlays: [{ name: "first" }] },
			metadata: { message: "first" },
		},
	});
	expect(first.history.version).toBe(1);
	const second = await call(`${root}/write`, "PUT", {
		scope,
		intent: { updateDocument: documentId },
		writePayload: {
			content: { dataOverlays: [{ name: "second" }] },
			metadata: { message: "second", ifLatestVersion: 1 },
		},
	});
	expect(second.history.version).toBe(2);
	const loaded = await call(`${root}/document/load`, "PUT", {
		scope,
		documentId,
	});
	expect(loaded.content.dataOverlays[0].name).toBe("second");
	const isolated = await call(`${root}/document/load`, "PUT", {
		scope: { type: "namespace", namespace: `${scope.namespace}-other` },
		documentId,
	});
	expect(isolated.content).toBeUndefined();
	const historical = await call(`${root}/document/load`, "PUT", {
		scope,
		documentId,
		version: 1,
	});
	expect(historical.content.dataOverlays[0].name).toBe("first");
	const listed = await call(`${root}/document`, "PUT", { scope });
	expect(
		listed.documents.some(
			(doc: { locator: { documentId: string; version: number } }) =>
				doc.locator.documentId === documentId && doc.locator.version === 2,
		),
	).toBe(true);
	const full = await call(`${root}/document/full`, "PUT", { scope });
	expect(
		full.documents.find(
			(doc: { documentId: string }) => doc.documentId === documentId,
		).content.dataOverlays[0].name,
	).toBe("second");
	const history = await call(`${root}/document/history`, "PUT", {
		scope,
		documentId,
		pageSize: 1,
	});
	expect(history.history[0].history.version).toBe(2);
	expect(history.pagingToken).toBe("2");
	const one = await call(
		`${root}/document/${encodeURIComponent(documentId)}?namespace=${encodeURIComponent(scope.namespace)}`,
		"GET",
	);
	expect(one.content.dataOverlays[0].name).toBe("second");
	const version = await call(
		`${root}/document/${encodeURIComponent(documentId)}/1?namespace=${encodeURIComponent(scope.namespace)}`,
		"GET",
	);
	expect(version.content.dataOverlays[0].name).toBe("first");
	const revisions = await call(
		`${root}/document/${encodeURIComponent(documentId)}/history?namespace=${encodeURIComponent(scope.namespace)}&pageSize=1`,
		"GET",
	);
	expect(revisions.history[0].history.version).toBe(2);
	const older = await call(
		`${root}/document/${encodeURIComponent(documentId)}/history?namespace=${encodeURIComponent(scope.namespace)}&startingAfterVersion=2`,
		"GET",
	);
	expect(
		older.history.map(
			(entry: { history: { version: number } }) => entry.history.version,
		),
	).toEqual([1]);
	const schema = await call(`${root}/type/schema`, "GET");
	expect(schema.properties.dataOverlays.type).toBe("array");
	expect(await call(`${root}/type/schema/scope`, "GET")).toBe("NAMESPACE");
	expect(
		(await call(`${root}/validate`, "PUT", { content: { enabled: true } }))
			.valid,
	).toBe(true);
	expect((await call(`${root}/validate`, "PUT", { content: null })).valid).toBe(
		false,
	);
	expect(
		(
			await call(`${root}/validate-content`, "PUT", {
				content: { enabled: true },
			})
		).valid,
	).toBe(true);
	expect(
		(await call(`${root}/validate-content`, "PUT", { content: ["invalid"] }))
			.valid,
	).toBe(false);
	const imported = await call(`${root}/import-marketplace-payload`, "PUT", {
		scope,
		documentId,
		content: { dataOverlays: [{ name: "imported" }] },
	});
	expect(imported.history.version).toBe(3);
	expect(
		(await call(`${root}/document/load`, "PUT", { scope, documentId })).content
			.dataOverlays[0].name,
	).toBe("imported");
	expect(
		(await call(`${root}/reset`, "PUT", { scope, documentId })).removedVersions,
	).toBe(3);
	expect(
		(await call(`${root}/document/load`, "PUT", { scope, documentId })).content,
	).toBeUndefined();
	const operations: [string, string][] = [
		["PUT", "/application/configs/custom/appconfig-gaia-mt-ns-config/document"],
		[
			"GET",
			"/application/configs/custom/appconfig-gaia-mt-ns-config/document/{documentId}",
		],
		[
			"GET",
			"/application/configs/custom/appconfig-gaia-mt-ns-config/document/{documentId}/{version}",
		],
		[
			"GET",
			"/application/configs/custom/appconfig-gaia-mt-ns-config/document/{documentId}/history",
		],
		[
			"PUT",
			"/application/configs/custom/appconfig-gaia-mt-ns-config/document/full",
		],
		[
			"PUT",
			"/application/configs/custom/appconfig-gaia-mt-ns-config/document/history",
		],
		[
			"PUT",
			"/application/configs/custom/appconfig-gaia-mt-ns-config/document/load",
		],
		[
			"PUT",
			"/application/configs/custom/appconfig-gaia-mt-ns-config/import-marketplace-payload",
		],
		["PUT", "/application/configs/custom/appconfig-gaia-mt-ns-config/reset"],
		[
			"GET",
			"/application/configs/custom/appconfig-gaia-mt-ns-config/type/schema",
		],
		[
			"GET",
			"/application/configs/custom/appconfig-gaia-mt-ns-config/type/schema/scope",
		],
		["PUT", "/application/configs/custom/appconfig-gaia-mt-ns-config/validate"],
		[
			"PUT",
			"/application/configs/custom/appconfig-gaia-mt-ns-config/validate-content",
		],
		["PUT", "/application/configs/custom/appconfig-gaia-mt-ns-config/write"],
	];
	expect([...covered].sort()).toEqual(
		operations.map(([method, path]) => `${method} /ai-fde/api${path}`).sort(),
	);
});
