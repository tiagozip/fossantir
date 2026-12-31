import { expect, test } from "bun:test";
import aiFde from "../services/ai-fde";

const call = async (method: string, namespace: string, payload?: unknown) => {
	const url = new URL(`http://localhost/ai-fde/api/internal-config/namespace/${namespace}`);
	const response = await aiFde.handle({
		req: new Request(url, { method }), url, path: url.pathname, method, body: async () => payload,
	});
	if (!response) throw new Error("unhandled");
	return { status: response.status, body: await response.json() };
};

test("dossier configuration persists by namespace", async () => {
	const first = `ri.test.namespace.${crypto.randomUUID()}`;
	const second = `ri.test.namespace.${crypto.randomUUID()}`;
	expect((await call("GET", first)).body.config).toEqual({});
	expect((await call("POST", first, { config: { theme: "dark", slots: ["a"] } })).status).toBe(200);
	expect((await call("GET", first)).body.config).toEqual({ theme: "dark", slots: ["a"] });
	expect((await call("POST", second, { config: { theme: "light" } })).body.config).toEqual({ theme: "light" });
	expect((await call("GET", first)).body.config.theme).toBe("dark");
	expect((await call("GET", second)).body.config.theme).toBe("light");
	expect((await call("POST", first, { config: "invalid" })).status).toBe(400);
});
