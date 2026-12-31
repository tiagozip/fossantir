import { expect, test } from "bun:test";
import { migrate } from "../db";
import { fallbackUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";
import { deployments } from "../services/code-workspaces";

await migrate();
await loadServices();

const prefix = "/foundry-container-service/api";

const call = async (method: string, path: string, input?: unknown) => {
	const url = new URL(`http://localhost${prefix}${path}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: input === undefined ? undefined : JSON.stringify(input),
	});
	const response = await dispatch(req, url, url.pathname);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

const owner = { ...fallbackUser, id: `workspace-owner-${crypto.randomUUID()}`, isAdmin: false };
const intruder = { ...fallbackUser, id: `workspace-intruder-${crypto.randomUUID()}`, isAdmin: false };

test("container deployments keep their session token away from other users", async () => {
	const container = await userContext.run(owner, async () =>
		(await call("POST", "/containers", { name: "owner notebook", imageType: "JUPYTER" })).json(),
	);
	const created = await userContext.run(owner, async () =>
		(await call("POST", `/containers/${encodeURIComponent(container.rid)}/deployments?branch=master`)).json(),
	);
	expect(created.sessionToken).toBeString();
	const listed = await userContext.run(intruder, async () =>
		(await call("GET", `/containers/${encodeURIComponent(container.rid)}/deployments`)).json(),
	);
	expect(listed.values).toHaveLength(1);
	expect(listed.values[0].deploymentRid).toBe(created.deploymentRid);
	expect(listed.values[0].sessionToken).toBeUndefined();
	expect(JSON.stringify(listed)).not.toContain(created.sessionToken);
	const external = await userContext.run(intruder, async () =>
		(await call("GET", `/containers/${encodeURIComponent(container.rid)}/external-deployments`)).text(),
	);
	expect(external).not.toContain(created.sessionToken);
});

test("agent deployments refuse an unknown container instead of deploying someone else's", async () => {
	const container = await userContext.run(owner, async () =>
		(await call("POST", "/containers", { name: "owner agent workspace", imageType: "JUPYTER" })).json(),
	);
	const before = deployments.length;
	const response = await userContext.run(intruder, () =>
		call("POST", "/containers/agent-deployment", {}),
	);
	expect(response.status).toBe(404);
	const body = await response.json();
	expect(body.sessionToken).toBeUndefined();
	expect(deployments.length).toBe(before);
	expect(deployments.some((entry) => entry.containerRid === container.rid)).toBe(false);
});
