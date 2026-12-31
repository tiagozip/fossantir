import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const as = (u: { id: string; username: string }): CurrentUser => ({
	id: u.id,
	username: u.username,
	displayName: u.username,
	email: "",
	isAdmin: false,
});

let alice: CurrentUser;
let bob: CurrentUser;
let directory: string;
let sourceId: string;
const previousDir = process.env.FOSSANTIR_FILES_DIR;

const call = async (user: CurrentUser, path: string, payload: unknown) => {
	const url = new URL(path, "http://localhost");
	const req = new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
	return userContext.run(user, async () => (await dispatch(req, url, url.pathname)) ?? new Response("{}", { status: 200 }));
};

beforeAll(async () => {
	alice = as(await createUser({ username: `s15e-alice-${suffix}`, isAdmin: false }));
	bob = as(await createUser({ username: `s15e-bob-${suffix}`, isAdmin: false }));
	directory = await mkdtemp(join(tmpdir(), "s15-files-"));
	process.env.FOSSANTIR_FILES_DIR = directory;
	await writeFile(join(directory, `${"a".repeat(60)}.csv`), "id\n1\n");
	await loadServices();
	const created = await call(alice, "/magritte-coordinator/api/source-store/source/v3", { name: `s15-files-${suffix}`, source: { type: "local-files" } });
	sourceId = (await created.json()) as string;
});

afterAll(async () => {
	if (previousDir === undefined) delete process.env.FOSSANTIR_FILES_DIR;
	else process.env.FOSSANTIR_FILES_DIR = previousDir;
	await rm(directory, { recursive: true, force: true });
});

test("a filter pattern cannot stall the server", async () => {
	const pattern = `${"*a".repeat(14)}b`;
	const started = Date.now();
	const response = await call(alice, `/magritte-coordinator/api/explore/file-based/${sourceId}/preview-filtered-files`, {
		root: { pathComponents: [] },
		filters: [{ processor: { pattern } }],
	});
	const elapsed = Date.now() - started;
	expect(response.status).toBe(200);
	expect((await response.json()).nodes).toEqual([]);
	expect(elapsed).toBeLessThan(2000);
});

test("a glob filter still selects the files it matches", async () => {
	const response = await call(alice, `/magritte-coordinator/api/explore/file-based/${sourceId}/preview-filtered-files`, {
		root: { pathComponents: [] },
		filters: [{ processor: { pattern: "*.csv" } }],
	});
	expect(response.status).toBe(200);
	expect((await response.json()).nodes).toHaveLength(1);
	const other = await call(alice, `/magritte-coordinator/api/explore/file-based/${sourceId}/preview-filtered-files`, {
		root: { pathComponents: [] },
		filters: [{ processor: { pattern: "*.json" } }],
	});
	expect((await other.json()).nodes).toEqual([]);
});

test("another user cannot explore someone else's source", async () => {
	const refused = await call(bob, `/magritte-coordinator/api/explore/file-based/${sourceId}/get-files`, { root: { pathComponents: [] } });
	expect(refused.status).toBe(403);
	const own = await call(alice, `/magritte-coordinator/api/explore/file-based/${sourceId}/get-files`, { root: { pathComponents: [] } });
	expect(own.status).toBe(200);
	expect((await own.json()).nodes).toHaveLength(1);
});
