import { afterAll, beforeAll, expect, test } from "bun:test";
import { pg } from "../db";
import { createOrganization, organizationsOf, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const folder = `ri.compass.main.folder.ops-${suffix}`;
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
const modulesPath = "/carbon-server/api/modules";

let owner: CurrentUser;
let outsider: CurrentUser;

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers: data === undefined ? {} : { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	return userContext.run(user, async () => {
		const response = await dispatch(req, url, url.pathname);
		if (!response) throw new Error(`Unhandled ${method} ${path}`);
		return response;
	});
};

const member = async (name: string): Promise<CurrentUser> => {
	const user = await createUser({ username: `ops-${name}-${suffix}`, isAdmin: false });
	setOrganizationMembers(createOrganization(`ops-${name}-${suffix}`).rid, [user.id]);
	return { id: user.id, username: user.username, displayName: user.username, email: "", isAdmin: false };
};

const newModule = async () => {
	const response = await call(owner, "POST", `${modulesPath}/v2`, { parentFolderRid: folder, defaultName: "guarded" });
	return ((await response.json()) as { module: { rid: string } }).module.rid;
};

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	await loadServices();
	owner = await member("owner");
	outsider = await member("outsider");
	const now = new Date().toISOString();
	resources.push({
		rid: folder,
		name: `ops-${suffix}`,
		type: "compass-project",
		parent: "ri.compass.main.folder.0",
		createdBy: owner.id,
		createdAt: now,
		updatedAt: now,
	});
}, 120000);

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

test("saved module states are listed for the module, hidden from outsiders and removed with it", async () => {
	const moduleRid = await newModule();
	const created = await Promise.all(
		["one", "two", "three"].map(async (page) => {
			const response = await call(owner, "PUT", `${modulesPath}/state`, {
				defaultName: page,
				parentFolderRid: folder,
				moduleState: { moduleRid, moduleVersion: "0.0.1", variableValues: {}, page },
			});
			return ((await response.json()) as { moduleStateRid: string }).moduleStateRid;
		}),
	);
	const listed = (await (await call(owner, "GET", `${modulesPath}/state/metadata/${moduleRid}`)).json()) as {
		states: { moduleStateRid: string }[];
	};
	expect(listed.states.map((state) => state.moduleStateRid).sort()).toEqual([...created].sort());
	expect((await call(outsider, "GET", `${modulesPath}/state/${created[0]}`)).ok).toBe(false);
	expect((await call(outsider, "PUT", `${modulesPath}/state/${created[0]}`, {})).ok).toBe(false);
	expect((await call(outsider, "POST", `${modulesPath}/delete-object-view-managed-module/${moduleRid}`, {})).ok).toBe(false);
	expect((await call(owner, "POST", `${modulesPath}/delete-object-view-managed-module/${moduleRid}`, {})).status).toBe(200);
	expect((await pg`select key from kv where key = ${created[0]}`).length).toBe(0);
	expect(resources.some((resource) => created.includes(resource.rid))).toBe(false);
});

test("a viewer reads template versions but cannot save a module", async () => {
	const viewer = await member("viewer");
	setOrganizationMembers(organizationsOf(owner.id)[0], [owner.id, viewer.id]);
	setOrganizationMembers(organizationsOf(viewer.id).at(-1) as string, []);
	const moduleRid = await newModule();
	state.roleGrants[folder] = [
		{ role: "compass:manage", principal: { type: "USER", id: owner.id } },
		{ role: "compass:view", principal: { type: "USER", id: viewer.id } },
	];
	try {
		const published = await call(owner, "POST", `${modulesPath}/${moduleRid}/versions/0.0.1/publish`, {});
		expect(published.ok).toBe(true);
		for (const prefix of ["templates", "v2/templates"])
			for (const version of ["versions-latest", "versions-published"]) {
				const path = `${modulesPath}/${prefix}/${moduleRid}/${version}`;
				const read = await call(viewer, "POST", path, {});
				expect(read.status).toBe(200);
				expect(((await read.json()) as { module: { rid: string } }).module.rid).toBe(moduleRid);
				expect((await call(outsider, "POST", path, {})).ok).toBe(false);
			}
		expect((await call(viewer, "PUT", `${modulesPath}/v2/${moduleRid}`, { definition: {}, metadata: {} })).status).toBe(403);
	} finally {
		delete state.roleGrants[folder];
	}
});

test("a legacy revert returns the restored module", async () => {
	const moduleRid = await newModule();
	const read = async () =>
		((await (await call(owner, "POST", `${modulesPath}/templates/${moduleRid}/versions-latest`, {})).json()) as {
			module: { definition: unknown; metadata: { version: string; title: { static: string } } };
		}).module;
	const original = await read();
	await call(owner, "PUT", `${modulesPath}/${moduleRid}`, {
		definition: original.definition,
		metadata: { ...original.metadata, title: { type: "static", static: "changed" } },
	});
	expect((await read()).metadata.title.static).toBe("changed");
	const reverted = (await (await call(owner, "POST", `${modulesPath}/revert/${moduleRid}`, { version: "0.0.1" })).json()) as {
		module: { metadata: { version: string } };
	};
	expect(reverted.module.metadata.version).toBe("0.0.3");
	expect((await read()).metadata.title.static).toBe("guarded");
});

test("workflow migrations belong to the organization that initiated them until aborted", async () => {
	const rid = `ri.archetype.main.workflow.${crypto.randomUUID()}`;
	const path = `/taurus/api/migration/${rid}`;
	const initiate = { type: "initiateMigration", initiateMigration: { config: { destinationFolderRid: folder } } };
	expect((await call(owner, "PUT", path, initiate)).status).toBe(200);
	expect((await call(outsider, "GET", path)).ok).toBe(false);
	expect((await call(outsider, "DELETE", path)).ok).toBe(false);
	expect(((await (await call(owner, "GET", path)).json()) as { archetypeWorkflowRid: string }).archetypeWorkflowRid).toBe(rid);
	expect((await call(owner, "DELETE", path)).status).toBe(200);
	const cleared = await call(outsider, "GET", path);
	expect(cleared.status).toBe(200);
	expect(await cleared.json()).toBeNull();
});

test("scenario model metadata is refused for another organization model graph", async () => {
	const created = await call(owner, "POST", "/opus-server/api/model-graph", {
		nodes: {},
		edges: [],
		domains: { region: { name: "Private region" } },
	});
	const modelGraphRid = (await created.json()) as string;
	const metadata = (user: CurrentUser) =>
		call(user, "POST", "/opus-server/api/scenario-model/metadata", {
			modelGraph: { type: "modelGraphRid", modelGraphRid },
		});
	expect(await (await metadata(owner)).json()).toEqual({
		type: "success",
		success: { domains: { region: { id: "region", name: "Private region" } } },
	});
	const refused = await metadata(outsider);
	expect(refused.ok).toBe(false);
	expect(await refused.text()).not.toContain("Private region");
});
