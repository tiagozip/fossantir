import { afterAll, beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { state } from "../lib/compass-state";
import { handleGit } from "../lib/git-transport";
import { commitToBranch } from "../lib/code-repo";
import { type Resource, resources } from "../lib/store";
import { issueShortLivedToken } from "../services/multipass";

const suffix = crypto.randomUUID().slice(0, 8);
const project = `ri.compass.main.folder.sg-${suffix}`;
const repo = `ri.stemma.main.repository.sg-${suffix}`;
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
const tokens: Record<string, string> = {};

const add = (rid: string, type: Resource["type"], parent: string | null, createdBy: string) => {
	const now = new Date().toISOString();
	resources.push({ rid, name: rid.split(".").pop() as string, type, parent, createdBy, createdAt: now, updatedAt: now });
};

const git = (who: string, service: string, method = "GET", sub = "info/refs") =>
	handleGit(
		new Request(`http://localhost/stemma/git/${repo}.git/${sub}?service=${service}`, {
			method,
			headers: { authorization: `Bearer ${tokens[who]}` },
		}),
		"/stemma/git",
	);

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	const owner = await createUser({ username: `sg-owner-${suffix}` });
	const outsider = await createUser({ username: `sg-outsider-${suffix}` });
	const viewer = await createUser({ username: `sg-viewer-${suffix}` });
	const foreign = await createUser({ username: `sg-foreign-${suffix}` });
	const orgA = createOrganization(`sg-a-${suffix}`);
	const orgB = createOrganization(`sg-b-${suffix}`);
	setOrganizationMembers(orgA.rid, [owner.id, outsider.id, viewer.id]);
	setOrganizationMembers(orgB.rid, [foreign.id]);
	add(project, "compass-project", "ri.compass.main.folder.0", owner.id);
	add(repo, "code-repository", project, owner.id);
	state.roleGrants[project] = [
		{ role: "compass:manage", principal: { type: "USER", id: owner.id } },
		{ role: "compass:view", principal: { type: "USER", id: viewer.id } },
	];
	await commitToBranch(repo, "master", "init", new Map([["a.txt", "secret\n"]]));
	for (const [name, user] of Object.entries({ owner, outsider, viewer, foreign }))
		tokens[name] = (await issueShortLivedToken(`sg-${name}`, 3600, user.id, "test")).accessToken;
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

test("git clone is refused for users without a role or in another organization", async () => {
	expect((await git("owner", "git-upload-pack")).status).toBe(200);
	expect((await git("viewer", "git-upload-pack")).status).toBe(200);
	expect((await git("outsider", "git-upload-pack")).status).toBe(403);
	expect((await git("foreign", "git-upload-pack")).status).toBe(404);
});

test("git push needs write access", async () => {
	expect((await git("owner", "git-receive-pack")).status).toBe(200);
	expect((await git("viewer", "git-receive-pack")).status).toBe(403);
	expect((await git("outsider", "git-receive-pack")).status).toBe(403);
	expect((await git("foreign", "git-receive-pack")).status).toBe(404);
	expect((await git("viewer", "git-receive-pack", "POST", "git-receive-pack")).status).toBe(403);
	expect((await git("outsider", "git-upload-pack", "POST", "git-upload-pack")).status).toBe(403);
});
