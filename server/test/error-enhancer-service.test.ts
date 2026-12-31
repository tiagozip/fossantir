import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";

beforeAll(async () => { await loadServices(); });

const call = async (path: string, body: unknown, base = "/ai-fde/api") => {
	const url = new URL(`http://localhost${base}${path}`);
	const response = await dispatch(new Request(url, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
	}), url, url.pathname);
	expect(response?.status).toBe(200);
	return response?.json();
};

test("ErrorEnhancerService classifies supported applications and explains distinct failures", async () => {
	expect((await call("/error-enhancer/is-enabled", { appId: "authoring-app" })).type).toBe("enabled");
	expect((await call("/error-enhancer/is-enabled", { appId: "unsupported" })).type).toBe("disabled");
	const timeout = await call("/error-enhancer/explain", { error: "Request timed out", context: { jobId: "run-123" } });
	expect(timeout.response.basic.explanation).toContain("timeout");
	expect(timeout.response.basic.explanation).toContain("run-123");
	const permission = await call("/error-enhancer/explain", { error: "Permission denied", context: {} });
	expect(permission.response.type).toBe("basic");
	expect(permission.response.basic.explanation).toContain("permissions");
	expect(permission.response.basic.explanation).not.toBe(timeout.response.basic.explanation);
	expect((await call("/error-enhancer/is-enabled", {}, "/code-assist-proxy/api")).type).toBe("enabled");
	expect((await call("/error-enhancer/is-enabled", { appId: "unsupported" }, "/code-assist-proxy/api")).type).toBe("disabled");
	expect((await call("/error-enhancer/explain", { error: "Java heap memory exceeded" }, "/code-assist-proxy/api")).response.basic.explanation).toContain("working set");
	expect((await call("/error-enhancer/explain", { error: "Permission denied" }, "/code-assist-proxy/api")).response.basic.explanation).toContain("permissions");
});
