import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { createUser } from "../lib/accounts";
import { readApollo } from "../lib/apollo-store";
import { type CurrentUser, userContext } from "../lib/current-user";
import { enrollmentRid } from "../lib/workspace-settings-store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
let user: CurrentUser;

beforeAll(async () => {
	await loadServices();
	const created = await createUser({ username: `enroll-user-${suffix}` });
	user = {
		id: created.id,
		username: created.username,
		displayName: created.username,
		email: "",
		isAdmin: false,
	};
});

const call = async (
	who: CurrentUser | undefined,
	method: string,
	path: string,
	value?: unknown,
) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: value === undefined ? undefined : JSON.stringify(value),
	});
	const run = () => dispatch(req, url, url.pathname);
	const response = who ? await userContext.run(who, run) : await run();
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

test("an ordinary user cannot rewrite the enrollment model configuration", async () => {
	const path = `/ai-fde/api/enrollments/enrollment/${enrollmentRid}/configuration`;
	expect((await call(undefined, "PUT", path, { maxReplicas: 3 })).status).toBe(204);
	const response = await call(user, "PUT", path, { maxReplicas: 999 });
	expect(response.status).toBe(403);
	expect(
		await kvGet("model-enrollment-management", `${enrollmentRid}:configuration`),
	).toEqual({ maxReplicas: 3 });
	expect((await call(user, "GET", path)).status).toBe(200);
});

test("an ordinary user cannot create, delete or install mission manager environments", async () => {
	const id = `mm-sec-${suffix}`;
	const collection = `/ai-fde/api/enrollments/${enrollmentRid}/mm-environments`;
	expect(
		(await call(user, "POST", collection, { mmEnvironmentId: `${id}-x` })).status,
	).toBe(403);
	expect((await call(undefined, "POST", collection, { mmEnvironmentId: id })).status).toBe(200);
	const item = `${collection}/${id}`;
	expect((await call(user, "DELETE", item)).status).toBe(403);
	expect((await call(user, "PUT", item, { displayName: "pwned" })).status).toBe(403);
	const install = await call(user, "POST", `${item}/spaces/space-${suffix}/install`, {
		playerName: "evil",
	});
	expect(install.status).toBe(403);
	const apollo = await readApollo();
	expect(
		apollo.entities.some((entity) => entity.apolloEntityId === `${id}:space-${suffix}`),
	).toBe(false);
	const listed = (await (await call(user, "GET", collection)).json()) as {
		id: string;
		displayName: string;
	}[];
	expect(listed.find((entry) => entry.id === id)?.displayName).toBe(id);
	expect(listed.some((entry) => entry.id === `${id}-x`)).toBe(false);
	expect((await call(undefined, "DELETE", item)).status).toBe(200);
});
