import { expect, test } from "bun:test";
import { migrate } from "../db";
import type { Service } from "../router";

await migrate();
const { default: allowDeny } = await import("../services/allow-deny-proxy-v2");
const { default: pass } = await import("../services/pass");

const call = async (service: Service, method: string, path: string, payload?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const response = await service.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => payload,
	});
	if (!response) return undefined;
	const text = await response.text();
	return { status: response.status, body: text ? JSON.parse(text) : undefined };
};

const base = "/allow-deny-proxy-v2/api";

test("rules decide by first match and default to allow", async () => {
	const deny = await call(allowDeny, "PUT", `${base}/rules`, { pattern: "*.blocked.example", action: "deny" });
	expect(deny?.status).toBe(200);
	const allow = await call(allowDeny, "PUT", `${base}/rules`, { pattern: "ok.blocked.example", action: "allow" });
	expect((await call(allowDeny, "POST", `${base}/check`, { value: "a.blocked.example" }))?.body).toMatchObject({
		decision: "deny",
		ruleId: deny?.body.id,
	});
	expect((await call(allowDeny, "POST", `${base}/check`, { value: "other.example" }))?.body.decision).toBe("allow");
	expect(allow?.body.action).toBe("allow");
});

test("rules can be listed and deleted, bad input is rejected", async () => {
	const created = await call(allowDeny, "PUT", `${base}/rules`, { pattern: "x.example", action: "deny" });
	const list = await call(allowDeny, "GET", `${base}/rules`);
	expect(list?.body.rules.some((rule: { id: string }) => rule.id === created?.body.id)).toBe(true);
	expect((await call(allowDeny, "DELETE", `${base}/rules/${created?.body.id}`))?.status).toBe(204);
	expect((await call(allowDeny, "DELETE", `${base}/rules/${created?.body.id}`))?.status).toBe(404);
	expect((await call(allowDeny, "PUT", `${base}/rules`, { pattern: "", action: "deny" }))?.status).toBe(400);
	expect((await call(allowDeny, "POST", `${base}/check`, {}))?.status).toBe(400);
	expect(await call(allowDeny, "GET", `${base}/nothing`)).toBeUndefined();
});

test("pass answers a status probe", async () => {
	const status = await call(pass, "GET", "/pass/api/status");
	expect(status?.body.status).toBe("ok");
	expect(await call(pass, "GET", "/pass/api/other")).toBeUndefined();
});
