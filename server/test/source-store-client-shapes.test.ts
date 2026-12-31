import { afterAll, beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { type Resource, resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const parentRid = `ri.compass.main.folder.src-${suffix}`;
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
let owner: CurrentUser;
let viewer: CurrentUser;
let outsider: CurrentUser;

const member = async (name: string): Promise<CurrentUser> => {
	const { id, username } = await createUser({ username: `${name}-${suffix}`, isAdmin: false });
	return { id, username, displayName: username, email: "", isAdmin: false };
};

const call = async (user: CurrentUser, method: string, path: string, payload?: unknown) => {
	const url = new URL(`http://localhost/magritte-coordinator/api/source-store${path}`);
	const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: payload === undefined ? undefined : JSON.stringify(payload) });
	const response = await userContext.run(user, () => dispatch(req, url, url.pathname));
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return { status: response.status, data: await response.json() };
};

const add = (apiName: string) =>
	call(owner, "POST", "/source/v3", {
		description: { name: `source ${apiName}`, description: "from the dialog", apiName },
		config: { source: { type: "postgres", host: "db.internal" } },
		runtimePlatformRequest: { type: "cloud", cloud: { networkEgresses: ["egress-1"], clientCertificates: [], serverCertificateBundles: [] } },
		parentRid,
	});

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	await loadServices();
	owner = await member("src-owner");
	viewer = await member("src-viewer");
	outsider = await member("src-outsider");
	setOrganizationMembers(createOrganization(`src-org-${suffix}`).rid, [owner.id, viewer.id]);
	const stamp = new Date().toISOString();
	resources.push({ rid: parentRid, name: `src-${suffix}`, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: owner.id, createdAt: stamp, updatedAt: stamp } as Resource);
	state.roleGrants[parentRid] = [
		{ role: "compass:manage", principal: { type: "USER", id: owner.id } },
		{ role: "compass:view", principal: { type: "USER", id: viewer.id } },
	];
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

test("addSourceV3 unwraps the description, config and platform the client sends", async () => {
	const { data: rid } = await add("dialog_one");
	const described = { name: "source dialog_one", description: "from the dialog", type: "postgres", apiName: "dialog_one" };
	expect((await call(owner, "GET", `/source/${rid}/description`)).data).toEqual(described);
	expect((await call(owner, "GET", "/sources/descriptions")).data[rid]).toEqual(described);
	expect((await call(owner, "POST", "/sources/description/bulk", [rid])).data[rid]).toEqual(described);
	expect((await call(owner, "GET", `/source/${rid}/config`)).data).toEqual({ source: { type: "postgres", host: "db.internal" } });
	expect((await call(owner, "GET", `/source/${rid}/runtimePlatform/v2`)).data.cloud.networkEgresses).toEqual(["egress-1"]);

	expect((await add("dialog_one")).status).toBe(409);
	expect((await add("1 bad")).status).toBe(400);
});

test("updating a description changes the name and text", async () => {
	const { data: rid } = await add("dialog_two");
	expect((await call(owner, "PUT", `/source/${rid}/description`, { name: "renamed", description: "new text", apiName: "dialog_three" })).status).toBe(200);
	expect((await call(owner, "GET", `/source/${rid}/description`)).data).toEqual({ name: "renamed", description: "new text", type: "postgres", apiName: "dialog_three" });
});

test("sources are described only to people who can see the folder, and configs stay with the owner", async () => {
	const { data: rid } = await add("dialog_four");
	await call(owner, "POST", "/source/agent/extend", { [rid]: ["agent-1"] });

	expect((await call(viewer, "GET", "/sources/descriptions")).data[rid].name).toBe("source dialog_four");
	expect((await call(viewer, "GET", `/source/${rid}/config/agent-1`)).status).toBe(403);
	expect((await call(owner, "GET", `/source/${rid}/config/agent-1`)).data.source.host).toBe("db.internal");

	expect((await call(outsider, "GET", "/sources/descriptions")).data[rid]).toBeUndefined();
	expect((await call(outsider, "GET", "/sources/rids")).data).not.toContain(rid);
	expect((await call(outsider, "POST", "/sources/description/bulk", [rid])).data).toEqual({});
	expect((await call(outsider, "GET", `/source/${rid}/description`)).status).toBe(403);
});

test("a source stays out of every bulk lookup for someone who cannot read it", async () => {
	const { data: rid } = await add("hidden_one");
	await call(owner, "POST", "/source/agent/extend", { [rid]: { agentIds: ["agent-hidden"] } });
	const lookups = [["/sources/agents/bulk", [rid]], ["/sources/api-names/bulk", [rid]], ["/sources/metadata", [rid]]] as const;
	for (const [path, body] of lookups) {
		expect(Object.keys((await call(viewer, "POST", path, body)).data)).toEqual([rid]);
		expect((await call(outsider, "POST", path, body)).data).toEqual({});
	}
	expect((await call(viewer, "POST", "/sources/agents", ["agent-hidden"])).data).toEqual({ "agent-hidden": [rid] });
	expect((await call(outsider, "POST", "/sources/agents", ["agent-hidden"])).data).toEqual({ "agent-hidden": [] });
	expect((await call(viewer, "GET", `/source/${rid}/agents`)).data).toEqual(["agent-hidden"]);
	for (const path of ["agents", "agents/pcloud", "agent", "runtimePlatform/v2"]) expect((await call(outsider, "GET", `/source/${rid}/${path}`)).status).toBe(403);
	expect((await call(owner, "GET", "/source/ri.magritte.main.source.absent/agents")).data.errorName).toBe("MagritteSourceStore:SourceNotFound");
});
