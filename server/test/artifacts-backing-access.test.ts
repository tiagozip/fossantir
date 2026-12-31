import { expect, test } from "bun:test";
import { state } from "../lib/compass-state";
import { type CurrentUser, fallbackUser, userContext } from "../lib/current-user";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

await loadServices();

const suffix = crypto.randomUUID().slice(0, 8);
const user = (name: string): CurrentUser => ({ ...fallbackUser, id: crypto.randomUUID(), username: `${name}-${suffix}`, isAdmin: false });
const owner = user("owner");
const viewer = user("viewer");
const grant = (principal: CurrentUser, role: string) => ({ role: `compass:${role}`, principal: { type: "USER" as const, id: principal.id } });

const project = (name: string, grants: ReturnType<typeof grant>[]) => {
	const rid = `ri.compass.main.folder.${name}-${suffix}`;
	const now = new Date().toISOString();
	resources.push({ rid, name: `${name}-${suffix}`, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: owner.id, createdAt: now, updatedAt: now });
	state.roleGrants[rid] = grants;
	return rid;
};
const shared = project("backing-shared", [grant(owner, "manage"), grant(viewer, "view")]);
const hidden = project("backing-hidden", [grant(owner, "manage")]);

const call = (as: CurrentUser, method: string, path: string, body?: unknown, headers?: Record<string, string>) =>
	userContext.run(as, async () => {
		const url = new URL(`http://localhost/artifacts/api${path}`);
		const response = await dispatch(new Request(url, { method, headers, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) }), url, url.pathname);
		if (!response) throw new Error(`Unhandled ${method} ${path}`);
		return response;
	});
const read = async (as: CurrentUser, path: string) => {
	const response = await call(as, "GET", path);
	expect(response.status).toBe(200);
	return response.json();
};
const create = async (name: string, parentCompassRid: string): Promise<string> => {
	const response = await call(owner, "PUT", "/repositories", { name: `${name}-${suffix}`, parentCompassRid });
	expect(response.status).toBe(200);
	return (await response.json()).artifactsRepositoryRid;
};
const back = async (rid: string, ...rids: string[]) =>
	expect((await call(owner, "POST", `/repositories/${rid}/updateBacking`, { backingRepositories: rids.map((item) => ({ rid: item })) })).status).toBe(200);

const app = await create("app", shared);
const middle = await create("middle", shared);
const secret = await create("secret", hidden);
const base = await create("base", shared);

test("transitive backing repositories follow the chain, survive cycles and hide what the caller cannot read", async () => {
	await back(app, middle);
	await back(middle, base, secret);
	await back(base, app);
	expect(await read(owner, `/repositories/${app}/backingRepositoriesWithTransitives`)).toEqual([middle, base, secret]);
	expect(await read(viewer, `/repositories/${app}/backingRepositoriesWithTransitives`)).toEqual([middle, base]);
	expect((await call(viewer, "GET", `/repositories/${secret}/backingRepositoriesWithTransitives`)).status).toBe(403);
	await back(base);
	expect(await read(owner, `/repositories/${base}/backingRepositoriesWithTransitives`)).toEqual([]);
});

test("remote choices for a repository leave out itself, loops and unreadable repositories", async () => {
	const artifact = `/repositories/${base}/contents/release/conda/noarch/remote-1.0-0.tar.bz2`;
	const { token } = await read(owner, `/repositories/${base}/conda/token`);
	expect((await call(owner, "PUT", artifact, "bytes", { "x-artifacts-token": token })).status).toBe(200);
	await back(secret, base);
	const resource = resources.find(({ rid }) => rid === app);
	if (!resource) throw new Error("missing repository resource");
	resource.description = "team packages";
	const importer = await create("importer", shared);
	const mine = new Set([app, middle, secret, base, importer]);
	const choices = async (as: CurrentUser, rid: string) =>
		((await read(as, `/repositories/${rid}/remote`)).repositories as { rid: string; metadata: { name: string; supportedLayouts: string[] } }[]).filter((item) => mine.has(item.rid));

	expect((await choices(owner, importer)).map(({ rid }) => rid)).toEqual([app, middle, secret]);
	expect((await choices(viewer, importer)).map(({ rid }) => rid)).toEqual([app, middle]);
	expect((await choices(owner, importer))[0].metadata).toEqual({ name: `app-${suffix}`, description: "team packages", supportedLayouts: ["CONDA"] });
	expect(await choices(owner, base)).toEqual([]);
	expect((await choices(owner, middle)).map(({ rid }) => rid)).toEqual([secret]);
	await back(app);
	expect((await choices(owner, importer)).map(({ rid }) => rid)).toEqual([middle, secret]);
	expect((await call(viewer, "GET", `/repositories/${secret}/remote`)).status).toBe(403);
});

test("repository permission checks answer for the calling user", async () => {
	expect(await read(owner, `/repositories/${app}/CONDA/WRITE`)).toBe(true);
	expect(await read(viewer, `/repositories/${app}/CONDA/READ`)).toBe(true);
	expect(await read(viewer, `/repositories/${app}/CONDA/WRITE`)).toBe(false);
	expect((await call(viewer, "GET", `/repositories/${secret}/CONDA/READ`)).status).toBe(403);
	expect((await call(owner, "GET", `/repositories/${app}/CONDA/OWN`)).status).toBe(400);
	expect((await call(owner, "GET", `/repositories/${app}/floppy/READ`)).status).toBe(400);
});
