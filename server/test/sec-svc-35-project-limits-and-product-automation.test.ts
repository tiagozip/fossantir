import { afterAll, beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
const suffix = crypto.randomUUID().slice(0, 8);
let plain: CurrentUser;

const as = (u: { id: string; username: string }): CurrentUser => ({ id: u.id, username: u.username, displayName: u.username, email: "", isAdmin: false });

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, { method, headers: data === undefined ? {} : { "content-type": "application/json" }, body: data === undefined ? undefined : JSON.stringify(data) });
	return userContext.run(user, async () => (await dispatch(req, url, url.pathname)) ?? new Response(null, { status: 404 }));
};

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	plain = as(await createUser({ username: `pl-user-${suffix}`, isAdmin: false }));
	await loadServices();
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

test("an ordinary signed-in user cannot set the organization's project limit", async () => {
	const enrollment = `enrollment-${suffix}`;
	const response = await call(plain, "POST", `/language-model-service/api/project-limits/enrollment/${enrollment}/project-limit`, { maximumProjects: 1 });
	expect(response.status).toBeGreaterThanOrEqual(400);
});

test("an ordinary signed-in user cannot recall or re-channel a marketplace product", async () => {
	const { marketplaceStore } = await import("../services/marketplace-data");
	const base = `/marketplace/api/automation/product/${marketplaceStore.rid}/flight-operations/release`;
	const recall = await call(plain, "POST", `${base}/recall`, { message: "denial of service", blockSetVersions: ["flight-operations-1"] });
	expect(recall.status).toBeGreaterThanOrEqual(400);
	const channels = await call(plain, "POST", `${base}/channels/flight-operations-1`, ["BLOCKED"]);
	expect(channels.status).toBeGreaterThanOrEqual(400);
	const clear = await call(plain, "POST", `${base}/clearRecall`, { targetRecallId: "anything" });
	expect(clear.status).toBeGreaterThanOrEqual(400);
});

test("an application builder organization role may manage product releases", async () => {
	const { marketplaceStore } = await import("../services/marketplace-data");
	const builder = as(await createUser({ username: `pl-builder-${suffix}`, isAdmin: false, roles: ["organization-application-builder"] }));
	const base = `/marketplace/api/automation/product/${marketplaceStore.rid}/flight-operations/release`;
	const channels = await call(builder, "POST", `${base}/channels/flight-operations-1`, ["STABLE"]);
	expect(channels.status).toBe(200);
});
