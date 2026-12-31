import { afterAll, beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
const suffix = crypto.randomUUID().slice(0, 8);
const aliceFolder = `ri.compass.main.folder.ml-a-${suffix}`;
let alice: CurrentUser;
let mallory: CurrentUser;

const as = (user: { id: string; username: string }): CurrentUser => ({
	id: user.id,
	username: user.username,
	displayName: user.username,
	email: "",
	isAdmin: false,
});

const call = (user: CurrentUser, method: string, path: string, body?: unknown) =>
	userContext.run(user, async () => {
		const url = new URL(`http://localhost/opus-server/api/map-layer/v1${path}`);
		const response = await dispatch(
			new Request(url, {
				method,
				headers: { "content-type": "application/json" },
				body: body === undefined ? undefined : JSON.stringify(body),
			}),
			url,
			url.pathname,
		);
		if (!response) throw new Error(`unhandled ${method} ${path}`);
		return response;
	});

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	await loadServices();
	alice = as(await createUser({ username: `ml-alice-${suffix}`, isAdmin: false }));
	mallory = as(await createUser({ username: `ml-mallory-${suffix}`, isAdmin: false }));
	const stamp = new Date().toISOString();
	resources.push({
		rid: aliceFolder,
		name: `ml-a-${suffix}`,
		type: "compass-folder",
		parent: null,
		createdBy: alice.id,
		createdAt: stamp,
		updatedAt: stamp,
	});
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

test("map layers are not readable or writable by other users", async () => {
	const layer = { description: "alice", layerDefinition: [{ type: "mapboxStyleDefinition", id: "a" }] };
	const created = await call(alice, "POST", "", { name: `layer ${suffix}`, parentFolderRid: aliceFolder, ...layer });
	expect(created.status).toBe(200);
	const rid = (await created.json()).mapLayerRid as string;
	const path = `/${encodeURIComponent(rid)}`;
	const read = await call(mallory, "GET", path);
	expect([403, 404]).toContain(read.status);
	expect(await read.text()).not.toContain("mapboxStyleDefinition");
	const written = await call(mallory, "PUT", path, { description: "hijacked", layerDefinition: [] });
	expect([403, 404]).toContain(written.status);
	const own = await call(alice, "GET", path);
	expect(own.status).toBe(200);
	expect((await own.json()).description).toBe("alice");
});
