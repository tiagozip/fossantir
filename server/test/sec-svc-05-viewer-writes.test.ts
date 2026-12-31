import { afterAll, beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
const project = `ri.compass.main.folder.sv5-${suffix}`;
let owner: CurrentUser;
let viewer: CurrentUser;

const as = (u: { id: string; username: string }): CurrentUser => ({ id: u.id, username: u.username, displayName: u.username, email: "", isAdmin: false });

const call = async (user: CurrentUser, method: string, path: string, data?: unknown, type = "application/json") => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers: data === undefined ? {} : { "content-type": type },
		body: data === undefined ? undefined : typeof data === "string" ? data : JSON.stringify(data),
	});
	return (await userContext.run(user, () => dispatch(req, url, decodeURIComponent(url.pathname)))) ?? new Response("unhandled", { status: 599 });
};

const children = () => resources.filter((resource) => resource.parent === project).map((resource) => resource.type);

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	await loadServices();
	owner = as(await createUser({ username: `sv5-owner-${suffix}`, isAdmin: false }));
	viewer = as(await createUser({ username: `sv5-viewer-${suffix}`, isAdmin: false }));
	const stamp = new Date().toISOString();
	resources.push({ rid: project, name: `sv5-${suffix}`, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: owner.id, createdAt: stamp, updatedAt: stamp });
	state.roleGrants[project] = [
		{ role: "compass:manage", principal: { type: "USER", id: owner.id } },
		{ role: "compass:view", principal: { type: "USER", id: viewer.id } },
	];
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

test("a project viewer cannot upload blobster files into the project", async () => {
	const refused = await call(viewer, "POST", `/blobster/api/foundry?parent=${project}&filename=x.txt`, "viewer bytes", "text/plain");
	expect(refused.status).toBe(403);
	expect(children()).toEqual([]);

	const allowed = await call(owner, "POST", `/blobster/api/foundry?parent=${project}&filename=x.txt`, "owner bytes", "text/plain");
	expect(allowed.status).toBe(200);
	expect(children()).toEqual(["blobster-file"]);
});

test("a project viewer cannot create a code repository in the project", async () => {
	const before = children().length;
	const refused = await call(viewer, "POST", "/code/api/repos", { name: `viewer-repo-${suffix}`, parentRid: project });
	expect(refused.status).toBe(403);
	expect(children().length).toBe(before);

	const allowed = await call(owner, "POST", "/code/api/repos", { name: `owner-repo-${suffix}`, parentRid: project });
	expect(allowed.status).toBe(200);
	expect(children().length).toBe(before + 1);
});

test("code editor settings belong to the user who saved them", async () => {
	const saved = await call(owner, "PUT", "/code/api/settings", { syntaxTheme: "OWNER_THEME", vimMode: true, showLineBlame: true });
	expect(saved.status).toBe(200);
	expect((await (await call(owner, "GET", "/code/api/settings")).json()).syntaxTheme).toBe("OWNER_THEME");

	const other = await (await call(viewer, "GET", "/code/api/settings")).json();
	expect(other.syntaxTheme).toBe("LIGHT");
	expect(other.vimMode).toBe(false);
	expect(other.showLineBlame).toBe(false);

	await call(viewer, "PUT", "/code/api/settings", { syntaxTheme: "VIEWER_THEME", aipFeatures: { maxCompletionLines: 3 } });
	const again = await (await call(owner, "GET", "/code/api/settings")).json();
	expect(again.syntaxTheme).toBe("OWNER_THEME");
	expect(again.aipFeatures.maxCompletionLines).toBe(10);
});
