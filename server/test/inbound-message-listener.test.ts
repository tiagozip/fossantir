import { test, expect, describe } from "bun:test";
import type { Ctx } from "../router";
import inboundMessageListener from "../services/inbound-message-listener";

describe("inbound-message-listener", () => {
	const service = inboundMessageListener;

	test("GET /targets returns empty list initially", async () => {
		const ctx: Ctx = {
			path: "/inbound-message-listener/api/targets",
			url: new URL("http://localhost/inbound-message-listener/api/targets"),
			method: "GET",
			req: new Request("http://localhost/inbound-message-listener/api/targets", { method: "GET" }),
			body: async () => ({}),
		};
		const res = await service.handle(ctx);
		expect(res).toBeDefined();
		if (!res) return;
		const data = await res.json();
		expect(data).toEqual({ values: [], nextPageToken: null });
		expect(res.status).toBe(200);
	});

	test("POST /targets creates a new target", async () => {
		const ctx: Ctx = {
			path: "/inbound-message-listener/api/targets",
			url: new URL("http://localhost/inbound-message-listener/api/targets"),
			method: "POST",
			req: new Request("http://localhost/inbound-message-listener/api/targets", { method: "POST" }),
			body: async () => ({ name: "test-target" }),
		};
		const res = await service.handle(ctx);
		expect(res).toBeDefined();
		if (!res) return;
		const data = await res.json();
		expect(data.rid).toMatch(/^ri\.inbound-message-listener\.main\.target\./);
		expect(data.name).toBe("test-target");
		expect(data.createdBy).toBeDefined();
		expect(data.createdAt).toBeDefined();
		expect(data.updatedAt).toBeDefined();
		expect(res.status).toBe(200);
	});

	test("POST /targets rejects invalid body", async () => {
		const ctx: Ctx = {
			path: "/inbound-message-listener/api/targets",
			url: new URL("http://localhost/inbound-message-listener/api/targets"),
			method: "POST",
			req: new Request("http://localhost/inbound-message-listener/api/targets", { method: "POST" }),
			body: async () => ([]),
		};
		const res = await service.handle(ctx);
		expect(res).toBeDefined();
		if (!res) return;
		const data = await res.json();
		expect(data.errorCode).toBe("INVALID_ARGUMENT");
		expect(res.status).toBe(400);
	});

	test("GET /targets/{rid} returns the created target", async () => {
		const createCtx: Ctx = {
			path: "/inbound-message-listener/api/targets",
			url: new URL("http://localhost/inbound-message-listener/api/targets"),
			method: "POST",
			req: new Request("http://localhost/inbound-message-listener/api/targets", { method: "POST" }),
			body: async () => ({ name: "test-target-get" }),
		};
		const createRes = await service.handle(createCtx);
		const created = await createRes!.json();

		const ctx: Ctx = {
			path: `/inbound-message-listener/api/targets/${created.rid}`,
			url: new URL(`http://localhost/inbound-message-listener/api/targets/${created.rid}`),
			method: "GET",
			req: new Request(`http://localhost/inbound-message-listener/api/targets/${created.rid}`, { method: "GET" }),
			body: async () => ({}),
		};
		const res = await service.handle(ctx);
		expect(res).toBeDefined();
		if (!res) return;
		const data = await res.json();
		expect(data.rid).toBe(created.rid);
		expect(data.name).toBe("test-target-get");
		expect(res.status).toBe(200);
	});

	test("PUT /targets/{rid} updates the target", async () => {
		const createCtx: Ctx = {
			path: "/inbound-message-listener/api/targets",
			url: new URL("http://localhost/inbound-message-listener/api/targets"),
			method: "POST",
			req: new Request("http://localhost/inbound-message-listener/api/targets", { method: "POST" }),
			body: async () => ({ name: "test-target-put" }),
		};
		const createRes = await service.handle(createCtx);
		const created = await createRes!.json();

		const ctx: Ctx = {
			path: `/inbound-message-listener/api/targets/${created.rid}`,
			url: new URL(`http://localhost/inbound-message-listener/api/targets/${created.rid}`),
			method: "PUT",
			req: new Request(`http://localhost/inbound-message-listener/api/targets/${created.rid}`, { method: "PUT" }),
			body: async () => ({ updated: true }),
		};
		const res = await service.handle(ctx);
		expect(res).toBeDefined();
		if (!res) return;
		const data = await res.json();
		expect(data.rid).toBe(created.rid);
		expect(data.name).toBe("test-target-put");
		expect(data.updated).toBe(true);
		expect(res.status).toBe(200);
	});

	test("DELETE /targets/{rid} deletes the target", async () => {
		const createCtx: Ctx = {
			path: "/inbound-message-listener/api/targets",
			url: new URL("http://localhost/inbound-message-listener/api/targets"),
			method: "POST",
			req: new Request("http://localhost/inbound-message-listener/api/targets", { method: "POST" }),
			body: async () => ({ name: "test-target-delete" }),
		};
		const createRes = await service.handle(createCtx);
		const created = await createRes!.json();

		const ctx: Ctx = {
			path: `/inbound-message-listener/api/targets/${created.rid}`,
			url: new URL(`http://localhost/inbound-message-listener/api/targets/${created.rid}`),
			method: "DELETE",
			req: new Request(`http://localhost/inbound-message-listener/api/targets/${created.rid}`, { method: "DELETE" }),
			body: async () => ({}),
		};
		const res = await service.handle(ctx);
		expect(res).toBeDefined();
		if (!res) return;
		expect(res.status).toBe(204);

		const getCtx: Ctx = {
			path: `/inbound-message-listener/api/targets/${created.rid}`,
			url: new URL(`http://localhost/inbound-message-listener/api/targets/${created.rid}`),
			method: "GET",
			req: new Request(`http://localhost/inbound-message-listener/api/targets/${created.rid}`, { method: "GET" }),
			body: async () => ({}),
		};
		const getRes = await service.handle(getCtx);
		expect(getRes).toBeDefined();
		if (!getRes) return;
		const getData = await getRes.json();
		expect(getData.errorCode).toBe("NOT_FOUND");
		expect(getRes.status).toBe(404);
	});
});
