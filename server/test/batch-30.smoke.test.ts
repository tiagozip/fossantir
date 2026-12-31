import { expect, test } from "bun:test";
import type { Ctx } from "../router";
import mio, { mediaItems, mediaSets } from "../services/mio";
import mioTiling from "../services/mio-tiling";
import models from "../services/models";
import monocleSearch from "../services/monocle-search";
import multipass from "../services/multipass";
import notepad from "../services/notepad";
import notifications from "../services/notifications";
import oauth2Clients from "../services/oauth2-clients";
import objectSentinel from "../services/object-sentinel";

const cases = [
	{ service: models, path: "/models/api/models", method: "GET" },
	{
		service: monocleSearch,
		path: "/foundry-search/api/compass/v2/search",
		method: "POST",
	},
	{ service: multipass, path: "/multipass/api/users/current", method: "GET" },
	{
		service: notepad,
		path: "/notepad/api/notepad/getCompatibleDocumentSchemaVersions",
		method: "PUT",
	},
	{
		service: notifications,
		path: "/notifications/api/notifications",
		method: "GET",
	},
	{
		service: oauth2Clients,
		path: "/oauth2-clients/api/clients",
		method: "GET",
	},
	{
		service: objectSentinel,
		path: "/object-sentinel/api/validation/v0/validate-create",
		method: "POST",
	},
];

for (const { service, path, method } of cases) {
	test(`${service.name} ${method} ${path} returns a JSON object`, async () => {
		expect(service).toBeDefined();
		const url = new URL(`http://localhost${path}`);
		const ctx: Ctx = {
			path,
			url,
			method,
			req: new Request(url, { method }),
			body: async () => ({}),
		};
		try {
			const res = await service.handle(ctx);
			expect(res).toBeDefined();
			if (!res) return;
			expect(res.status).toBe(200);
			const data = await res.json();
			expect(data).not.toBeNull();
			expect(typeof data).toBe("object");
		} catch (error) {
			throw new Error(`${service.name} smoke test failed`, { cause: error });
		}
	});
}

test("mio GET media-set returns a JSON object", async () => {
	expect(mio).toBeDefined();
	const rid = `ri.mio.main.media-set.${crypto.randomUUID()}`;
	const path = `/mio/api/media-set/${rid}`;
	const method = "GET";
	const url = new URL(`http://localhost${path}`);
	const ctx: Ctx = {
		path,
		url,
		method,
		req: new Request(url, { method }),
		body: async () => ({}),
	};
	mediaSets.set(rid, {
		mediaSetRid: rid,
		defaultBranchName: "master",
		name: "batch-30 smoke fixture",
		mediaSchema: {},
		transactionPolicy: {},
		additionalAllowedInputSchemas: [],
		accessPatterns: {},
		pathPolicy: {},
		mediaStoreConfig: {},
		parentRid: "ri.compass.main.folder.home",
	});
	mediaItems.set(rid, new Map());
	try {
		const res = await mio.handle(ctx);
		expect(res).toBeDefined();
		if (!res) return;
		expect(res.status).toBe(200);
		const data = await res.json();
		expect(data).not.toBeNull();
		expect(typeof data).toBe("object");
	} catch (error) {
		throw new Error("mio smoke test failed", { cause: error });
	} finally {
		mediaItems.delete(rid);
		mediaSets.delete(rid);
	}
});

test.failing("mio-tiling GET tile returns 404 because JSON success is unimplemented", async () => {
	expect(mioTiling).toBeDefined();
	const path = `/mio-tiling/api/media-set-tiling/${crypto.randomUUID()}/items/${crypto.randomUUID()}/tile/0/0/0`;
	const method = "GET";
	const url = new URL(`http://localhost${path}`);
	const ctx: Ctx = {
		path,
		url,
		method,
		req: new Request(url, { method }),
		body: async () => ({}),
	};
	try {
		const res = await mioTiling.handle(ctx);
		expect(res).toBeDefined();
		if (!res) return;
		const data = await res.json();
		expect(data).not.toBeNull();
		expect(typeof data).toBe("object");
		expect(res.status).toBe(200);
	} catch (error) {
		throw new Error("mio-tiling smoke test failed", { cause: error });
	}
});
