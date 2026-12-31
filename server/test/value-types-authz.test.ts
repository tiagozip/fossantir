import { afterAll, beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { type Resource, resources } from "../lib/store";
import { findValueType } from "../lib/value-types";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const PREFIX = "/ontology-metadata/api/type-registry/value-types";
const projectA = `ri.compass.main.folder.vt-a-${suffix}`;
const projectB = `ri.compass.main.folder.vt-b-${suffix}`;

const as = (u: { id: string; username: string }): CurrentUser => ({
	id: u.id,
	username: u.username,
	displayName: u.username,
	email: "",
	isAdmin: false,
});

const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
let owner: CurrentUser;
let attacker: CurrentUser;

const call = async (user: CurrentUser, method: string, rest: string, payload?: unknown) => {
	const url = new URL(`http://localhost${PREFIX}${rest}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: payload === undefined ? undefined : JSON.stringify(payload),
	});
	const res = await userContext.run(user, () => dispatch(req, url, url.pathname));
	const text = (await res?.text()) ?? "";
	return { status: res?.status ?? 0, data: text ? JSON.parse(text) : null };
};

const project = (rid: string, createdBy: string) => {
	const now = new Date().toISOString();
	resources.push({ rid, name: rid.split(".").pop() as string, type: "compass-project" as Resource["type"], parent: "ri.compass.main.folder.0", createdBy, createdAt: now, updatedAt: now });
};

beforeAll(async () => {
	const o = await createUser({ username: `vt-owner-${suffix}`, isAdmin: false });
	const a = await createUser({ username: `vt-attacker-${suffix}`, isAdmin: false });
	owner = as(o);
	attacker = as(a);
	project(projectA, o.id);
	project(projectB, a.id);
	state.roleGrants[projectA] = [{ role: "compass:manage", principal: { type: "USER", id: o.id } }];
	state.roleGrants[projectB] = [{ role: "compass:manage", principal: { type: "USER", id: a.id } }];
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	await loadServices();
});



afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
	delete state.roleGrants[projectA];
	delete state.roleGrants[projectB];
	for (const rid of [projectA, projectB]) {
		const index = resources.findIndex((r) => r.rid === rid);
		if (index >= 0) resources.splice(index, 1);
	}
});

test("a user without a role on the namespace cannot read, list, change or delete a value type", async () => {
	const created = await call(owner, "POST", "", {
		apiName: `secretType${suffix.replace(/-/g, "")}`,
		displayMetadata: { displayName: "Secret type", description: "internal" },
		baseType: { type: "string", string: {} },
		permissioningRid: { type: "compassNamespace", compassNamespace: projectA },
	});
	expect(created.status).toBe(200);
	const rid = created.data.rid as string;

	expect((await call(owner, "POST", `/get/${rid}`, {})).status).toBe(200);

	expect((await call(attacker, "POST", `/get/${rid}`, {})).status).not.toBe(200);
	expect((await call(attacker, "POST", `/get/${rid}/versions`, {})).status).not.toBe(200);
	const batch = await call(attacker, "POST", "/batch-get-value-types", { valueTypes: [{ rid }] });
	expect(JSON.stringify(batch.data ?? {})).not.toContain(rid);
	const scoped = await call(attacker, "POST", "/get-value-types-in-scope", {});
	expect(JSON.stringify(scoped.data ?? {})).not.toContain(rid);

	expect((await call(attacker, "PUT", `/${rid}`, { displayMetadata: { displayName: "pwned" } })).status).not.toBe(204);
	expect((await call(attacker, "POST", `/version/${rid}`, { baseType: { type: "integer", integer: {} } })).status).not.toBe(200);
	expect((await call(attacker, "DELETE", `/${rid}`)).status).not.toBe(204);

	const stored = findValueType(rid);
	expect(stored?.displayMetadata.displayName).toBe("Secret type");
	expect(stored?.versions).toHaveLength(1);

	const own = await call(attacker, "POST", "", {
		apiName: `mine${suffix.replace(/-/g, "")}`,
		displayMetadata: { displayName: "Mine", description: "" },
		baseType: { type: "string", string: {} },
		permissioningRid: { type: "compassNamespace", compassNamespace: projectB },
	});
	expect(own.status).toBe(200);
	expect((await call(attacker, "DELETE", `/${own.data.rid}`)).status).toBe(204);
});

test("a refused update leaves the value type unchanged", async () => {
	const { data } = await call(owner, "POST", "", {
		apiName: `before_${suffix}`,
		displayMetadata: { displayName: "Before" },
		baseType: { type: "string", string: {} },
		permissioningRid: { type: "compassNamespace", compassNamespace: projectA },
	});
	const refused = await call(owner, "PUT", `/${data.rid}`, { apiName: `after_${suffix}`, displayMetadata: { displayName: " " } });
	expect(refused.status).toBe(400);
	expect(findValueType(data.rid)?.apiName).toBe(`before_${suffix}`);
	expect((await call(owner, "DELETE", `/${data.rid}`)).status).toBe(204);
});
