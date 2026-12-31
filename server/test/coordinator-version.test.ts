import { expect, test } from "bun:test";
import { kvSet } from "../db";
import { coordinatorVersion, latestBootstrapperVersion, nativeCoordinatorVersion, nativeLatestBootstrapperVersion } from "../services/coordinator-version";

const call = async (service: typeof coordinatorVersion, path = service.prefix) => {
	const url = new URL(path, "http://localhost");
	const response = await service.handle({ url, path: url.pathname, method: "GET", req: new Request(url), body: async () => ({}) });
	expect(response?.status).toBe(200);
	return response?.json();
};

test("coordinator and bootstrapper versions reflect their independently configured deployment settings", async () => {
	await kvSet("magritte-coordinator", "version", { version: "3.4.5" });
	await kvSet("bootvisor", "latest-version", { version: "6.7.8-rc1" });
	expect(await call(coordinatorVersion, "/ai-fde/api/version")).toEqual({ version: { major: 3, minor: 4, patch: 5 } });
	expect(await call(latestBootstrapperVersion, "/ai-fde/api/latest-bootstrapper-version")).toEqual({ version: { major: 6, minor: 7, patch: 8 } });
	expect(await call(nativeCoordinatorVersion)).toEqual({ version: { major: 3, minor: 4, patch: 5 } });
	expect(await call(nativeLatestBootstrapperVersion)).toEqual({ version: { major: 6, minor: 7, patch: 8 } });
	await kvSet("magritte-coordinator", "version", { version: "3.4.6" });
	expect((await call(coordinatorVersion)).version.patch).toBe(6);
});
