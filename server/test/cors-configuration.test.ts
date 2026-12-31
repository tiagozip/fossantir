import { beforeAll, expect, test } from "bun:test";
import { kvGet, pg } from "../db";
import { configuredCorsOrigin } from "../lib/cors";
import { enrollmentRid } from "../lib/workspace-settings-store";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);
const enrollment = `cors-${crypto.randomUUID()}`;
const call = async (method: string, path: string, body?: unknown) => {
	const url = new URL(`http://localhost/control-panel/api${path}`);
	const response = await dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) }), url, url.pathname);
	if (!response) throw new Error(`unhandled ${path}`);
	return response;
};

test("CORS settings patch one domain without losing another and remain scoped to enrollment", async () => {
	const path = `/cors/enrollment/${enrollment}`;
	expect(await (await call("GET", `${path}/is-available`)).json()).toBe(false);
	const patches = await Promise.all([
		call("PUT", path, { domain: "app.localhost", allowedOrigins: ["https://client.test", "https://client.test"] }),
		call("PUT", path, { domain: "other.localhost", allowedOrigins: ["https://other.test"] }),
	]);
	expect(patches.map((response) => response.status)).toEqual([200, 200]);
	const direct = await pg`select value from kv where namespace = 'cors-configurations' and key = ${enrollment}`;
	const result = await (await call("GET", path)).json();
	expect(direct[0].value).toEqual(result);
	expect(result["app.localhost"].allowedOrigins).toEqual(["https://client.test"]);
	expect(result["other.localhost"].allowedOrigins).toEqual(["https://other.test"]);
	expect(await kvGet("cors-configurations", enrollment)).toEqual(result);
	await pg`insert into kv (namespace, key, value) values ('cors-configurations', ${`${enrollment}-stored`}, ${result})`;
	expect(await (await call("GET", `/cors/enrollment/${enrollment}-stored`)).json()).toEqual(result);
	expect(await (await call("GET", `${path}/is-available`)).json()).toBe(true);
	expect(await (await call("GET", `/cors/enrollment/${enrollment}-other`)).json()).toEqual({});
	expect((await call("PUT", path, { domain: "app.localhost", allowedOrigins: ["javascript:bad"] })).status).toBe(400);
	expect((await call("PUT", path, { domain: "../escape", allowedOrigins: ["https://safe.test"] })).status).toBe(400);
	expect(await (await call("GET", path)).json()).toEqual(result);
	const isolated = await (await call("PUT", `/cors/enrollment/${enrollment}-other`, {domain: "app.localhost", allowedOrigins: ["https://isolated.test"]})).json();
	expect(isolated["app.localhost"].allowedOrigins).toEqual(["https://isolated.test"]);
	expect(await (await call("GET", path)).json()).toEqual(result);
	const removed = await call("PUT", path, { domain: "app.localhost", configuration: null });
	expect(removed.status).toBe(200);
	expect(await removed.json()).toEqual({ "other.localhost": result["other.localhost"] });
	expect(await (await call("GET", path)).json()).toEqual({ "other.localhost": result["other.localhost"] });
	await call("PUT", `/cors/enrollment/${enrollmentRid}`, { domain: "localhost", allowedOrigins: ["https://allowed.test"] });
	expect(await configuredCorsOrigin(new Request("http://localhost/api/v2/ontologies", { headers: { origin: "https://allowed.test" } }), "/api/v2/ontologies")).toBe("https://allowed.test");
	expect(await configuredCorsOrigin(new Request("http://localhost/api/v2/ontologies", { headers: { origin: "https://blocked.test" } }), "/api/v2/ontologies")).toBeUndefined();
	await pg`delete from kv where namespace = 'cors-configurations' and key in (${enrollment}, ${enrollmentRid}, ${`${enrollment}-stored`}, ${`${enrollment}-other`})`;
});
