import { expect, test } from "bun:test";
import { podsOf } from "../lib/compute-module-pods";
import { userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

await loadServices();

const attacker = {
	id: "11111111-2222-3333-4444-555555555555",
	username: "attacker",
	displayName: "Attacker",
	email: "attacker@example.com",
	isAdmin: false,
};

const prefix = "/contour-backend-multiplexer/api";
const call = async (method: string, suffix: string, value: unknown = {}) => {
	const url = new URL(`http://localhost${prefix}${suffix}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: method === "GET" ? undefined : JSON.stringify(value),
	});
	const response = await userContext.run(attacker, () => dispatch(req, url, url.pathname));
	if (!response) throw new Error(`unhandled ${method} ${suffix}`);
	return response;
};

test("a non-admin cannot start a deployed app with an unbounded replica count", async () => {
	const created = await call("POST", "/deployed-apps", {
		parentFolderRid: "ri.compass.main.folder.proj-demo",
		displayName: `replica flood ${crypto.randomUUID()}`,
	});
	const rid = (await created.json()).deployedAppRid as string;
	const configured = await call("PUT", `/deployed-apps/${rid}`, {
		runtimeParameters: {
			runtimeParamsV1: { scalingConfig: { minReplicas: 5000, maxReplicas: 100000 } },
		},
	});
	expect(configured.status).toBe(204);
	const config = await (await call("GET", `/deployed-apps/${rid}`)).json();
	expect(config.runtimeParameters.runtimeParamsV1.scalingConfig.minReplicas).toBe(16);
	expect(config.runtimeParameters.runtimeParamsV1.scalingConfig.maxReplicas).toBe(16);
	expect((await call("POST", `/deployed-apps/${rid}/start`)).status).toBe(204);
	expect(podsOf(rid).length).toBe(16);
	await call("POST", `/deployed-apps/${rid}/stop`);
});
