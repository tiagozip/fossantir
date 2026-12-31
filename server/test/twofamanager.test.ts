import { test, expect } from "bun:test";
import type { Ctx } from "../router";
import twofamanager from "../services/twofamanager";

test("GET /twofamanager/api returns empty page", async () => {
    const path = "/twofamanager/api";
    const method = "GET";
    const url = new URL(`http://localhost${path}`);
    const ctx: Ctx = {
        path,
        url,
        method,
        req: new Request(url, { method }),
        body: async () => ({}),
    };
    const res = await twofamanager.handle(ctx);
    expect(res).toBeDefined();
    if (!res) return;
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data).toEqual({ values: [], nextPageToken: null });
});

test("POST /twofamanager/api returns 404", async () => {
    const path = "/twofamanager/api";
    const method = "POST";
    const url = new URL(`http://localhost${path}`);
    const ctx: Ctx = {
        path,
        url,
        method,
        req: new Request(url, { method }),
        body: async () => ({}),
    };
    const res = await twofamanager.handle(ctx);
    expect(res).toBeDefined();
    if (!res) return;
    expect(res.status).toBe(404);
    const data = await res.json();
    expect(data).toMatchObject({
        errorCode: "NOT_FOUND",
        errorName: "Default:NotFound",
        parameters: { service: "TwoFactorManagerService", method, path },
    });
});

test("GET /twofamanager/api/something returns 404", async () => {
    const path = "/twofamanager/api/something";
    const method = "GET";
    const url = new URL(`http://localhost${path}`);
    const ctx: Ctx = {
        path,
        url,
        method,
        req: new Request(url, { method }),
        body: async () => ({}),
    };
    const res = await twofamanager.handle(ctx);
    expect(res).toBeDefined();
    if (!res) return;
    expect(res.status).toBe(404);
    const data = await res.json();
    expect(data).toMatchObject({
        errorCode: "NOT_FOUND",
        errorName: "Default:NotFound",
        parameters: { service: "TwoFactorManagerService", method, path },
    });
});

test("GET /twofamanager/api/admin/search/{username} lists no enrolled 2fa accounts", async () => {
	const path = "/twofamanager/api/admin/search/newbie";
	const url = new URL(`http://localhost${path}`);
	const res = await twofamanager.handle({ path, url, method: "GET", req: new Request(url), body: async () => ({}) });
	expect(res?.status).toBe(200);
	expect(await res?.json()).toEqual([]);
});
