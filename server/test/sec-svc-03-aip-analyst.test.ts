import { expect, test } from "bun:test";
import { migrate } from "../db";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";

await migrate();
const { default: analyst } = await import("../services/aip-analyst");

const suffix = crypto.randomUUID().slice(0, 8);
const as = (user: { id: string; username: string }, isAdmin = false): CurrentUser => ({
	id: user.id,
	username: user.username,
	displayName: user.username,
	email: "",
	isAdmin,
});

const call = (user: CurrentUser, method: string, path: string, payload?: unknown) => {
	const url = new URL(`http://localhost/aip-analyst/api${path}`);
	return userContext.run(user, async () => {
		const res = await analyst.handle({
			req: new Request(url, { method }),
			url,
			path: url.pathname,
			method,
			body: async () => payload ?? {},
		});
		if (!res) throw new Error(`unhandled ${method} ${path}`);
		return res;
	});
};

test("only an admin can change which skills a group receives", async () => {
	const user = as(await createUser({ username: `s03-skill-user-${suffix}` }));
	const admin = as(await createUser({ username: `s03-skill-admin-${suffix}` }), true);
	const enrollment = `ri.multipass..enrollment.s03${suffix}`;
	const body = { groupSkills: { g1: [{ target: { skill: { skillRid: "ri.aip-agents.main.skill.x" } }, enabled: true }] } };

	const refused = await call(user, "POST", `/group-skills/${enrollment}/groups/skills/set`, body);
	expect(refused.status).toBe(403);
	const none = await (await call(admin, "POST", `/group-skills/${enrollment}/groups/skills`, { groupIds: ["g1"] })).json();
	expect(none.groupSkills.g1).toEqual([]);

	const allowed = await call(admin, "POST", `/group-skills/${enrollment}/groups/skills/set`, body);
	expect(allowed.status).toBe(204);
	const stored = await (await call(user, "POST", `/group-skills/${enrollment}/groups/skills`, { groupIds: ["g1"] })).json();
	expect(stored.groupSkills.g1.length).toBe(1);
});

test("the analyst prompt only describes datasets the caller can read", async () => {
	const { datasetContext } = await import("../lib/analyst-runner");
	const { resources, schemas } = await import("../lib/store");
	const { createOrganization, setOrganizationMembers } = await import("../lib/access");
	const owner = await createUser({ username: `s03-ctx-owner-${suffix}` });
	const outsider = as(await createUser({ username: `s03-ctx-outsider-${suffix}` }));
	const other = await createUser({ username: `s03-ctx-other-${suffix}` });
	const orgA = createOrganization(`s03-ctx-a-${suffix}`);
	const orgB = createOrganization(`s03-ctx-b-${suffix}`);
	setOrganizationMembers(orgA.rid, [owner.id]);
	setOrganizationMembers(orgB.rid, [outsider.id, other.id]);
	const rid = `ri.foundry.main.dataset.s03ctx-${suffix}`;
	const stamp = new Date().toISOString();
	resources.push({ rid, name: `s03_salaries_${suffix}`, type: "dataset", parent: null, createdBy: owner.id, createdAt: stamp, updatedAt: stamp });
	schemas.push({ datasetRid: rid, branchId: "master", fields: [{ name: "ssn_secret", type: "STRING", nullable: true }] });
	const ownerView = await userContext.run(as(owner), () => datasetContext([rid]));
	expect(ownerView).toContain("ssn_secret");
	const leaked = await userContext.run(outsider, () => datasetContext([rid]));
	expect(leaked).not.toContain("ssn_secret");
	expect(leaked).not.toContain(`s03_salaries_${suffix}`);
});
