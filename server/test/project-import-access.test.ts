import { beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";
import { addProjectImports } from "../services/compass-extras";

const suffix = crypto.randomUUID().slice(0, 8);

beforeAll(async () => {
	await loadServices();
});

test("project imports leave out resources the reader cannot open", async () => {
	const [alice, bob] = await Promise.all(["imp-alice", "imp-bob"].map((name) => createUser({ username: `${name}-${suffix}` })));
	setOrganizationMembers(createOrganization(`imp-a-${suffix}`).rid, [alice.id]);
	setOrganizationMembers(createOrganization(`imp-b-${suffix}`).rid, [bob.id]);
	const at = new Date().toISOString();
	const add = (name: string, owner: string) => {
		const rid = `ri.compass.main.folder.${name}-${suffix}`;
		resources.push({ rid, name: `${name}-${suffix}`, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: owner, createdAt: at, updatedAt: at });
		return rid;
	};
	const target = add("imp-target", bob.id);
	const open = add("imp-open", bob.id);
	const secret = add("imp-secret", alice.id);
	addProjectImports(target, [open, secret]);
	const user: CurrentUser = { id: bob.id, username: bob.username, displayName: "bob", email: "", isAdmin: false };
	const url = new URL(`http://localhost/compass/api/projects/imports/${target}`);
	const req = new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
	const response = await userContext.run(user, () => dispatch(req, url, url.pathname));
	if (!response) throw new Error("unhandled project imports");
	expect(response.status).toBe(200);
	const { values } = await response.json();
	expect(values.map((item: { importedFileSystemResource: { resourceRid: string } }) => item.importedFileSystemResource.resourceRid)).toEqual([open]);
	expect(JSON.stringify(values)).not.toContain("imp-secret");
});
