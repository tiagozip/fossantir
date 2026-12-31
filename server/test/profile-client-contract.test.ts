import { expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { fallbackUser, userContext } from "../lib/current-user";
import { resources } from "../lib/store";
import { enrollmentRid } from "../lib/workspace-settings-store";
import { dispatch, loadServices } from "../router";

await loadServices();

const admin = { ...fallbackUser, isAdmin: true };
const account = async (name: string) => {
	const { id, username } = await createUser({ username: `${name}-${crypto.randomUUID().slice(0, 8)}`, isAdmin: false });
	setOrganizationMembers(createOrganization(username).rid, [id]);
	return { ...fallbackUser, id, username, isAdmin: false, roles: [] };
};
const member = await account("profile-member");
const stranger = await account("profile-stranger");

const call = (user: typeof admin, method: string, path: string, input?: unknown) => {
	const url = new URL(`http://localhost/vector/api${path}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: input === undefined ? undefined : JSON.stringify(input),
	});
	return userContext.run(user, async () => {
		const response = await dispatch(req, url, url.pathname);
		if (!response) throw new Error(`unhandled ${method} ${path}`);
		return response;
	});
};

const project = (createdBy: string) => {
	const rid = `ri.compass.main.project.${crypto.randomUUID()}`;
	const timestamp = new Date().toISOString();
	resources.push({ rid, name: "profile target", type: "compass-project", parent: null, createdBy, createdAt: timestamp, updatedAt: timestamp });
	return rid;
};

const createProfile = async () =>
	(await (await call(admin, "POST", `/enrollment-profiles/${enrollmentRid}`, {
		profileName: `python-${crypto.randomUUID()}`,
		artifactsBackingRepos: ["ri.artifacts.main.repository.first"],
		environmentConfig: { condaEnvironmentBySubtype: { DEFAULT: { bootstrapPackageMatchSpecs: ["vector"], packageMatchSpecs: ["python=3.11"] } }, jarDependencies: [] },
		sparkProfilesConfig: { sparkProfiles: ["SMALL"] },
		orgMarkings: [],
		ownerRoleGrants: [{ type: "group", group: { id: "owners" } }],
		viewerRoleGrants: [],
	})).json()) as { rid: string; profileName: string };

test("profiles read back in the decorated shape after config and permission updates", async () => {
	const { rid, profileName } = await createProfile();
	const path = `/profiles/${rid}`;
	const initial = await (await call(admin, "GET", path)).json();
	expect(initial.ownerRoleGrants).toEqual([{ type: "group", group: { id: "owners" } }]);
	expect(initial.viewerRoleGrants).toEqual([]);
	expect(initial.profile).toMatchObject({
		profileRid: rid,
		profileName,
		environmentConfig: {
			artifactsSource: { type: "artifacts", artifacts: { backingRepositoryRids: ["ri.artifacts.main.repository.first"] } },
			condaEnvironmentBySubtype: { DEFAULT: { packageMatchSpecs: ["python=3.11"] } },
		},
		sparkConfig: { type: "profiles", profiles: { sparkProfiles: ["SMALL"] } },
	});

	expect((await call(admin, "POST", `${path}/config`, { sparkProfilesConfig: { sparkProfiles: ["LARGE"] } })).status).toBe(200);
	const everyone = [{ type: "everyone", everyone: {} }];
	expect((await call(admin, "POST", `${path}/permissions`, { orgMarkings: ["marking"], ownerRoleGrants: [], viewerRoleGrants: everyone })).status).toBe(200);
	const updated = await (await call(admin, "GET", path)).json();
	expect(updated.profile.sparkConfig.profiles.sparkProfiles).toEqual(["LARGE"]);
	expect(updated.profile.environmentConfig.condaEnvironmentBySubtype.DEFAULT.packageMatchSpecs).toEqual(["python=3.11"]);
	expect(updated).toMatchObject({ orgMarkings: ["marking"], ownerRoleGrants: [], viewerRoleGrants: everyone });
	const { decoratedProfiles } = await (await call(admin, "GET", `/enrollment-profiles/${enrollmentRid}`)).json();
	expect(decoratedProfiles.find((entry: { profile: { profileRid: string } }) => entry.profile.profileRid === rid)).toEqual(updated);
	expect((await call(member, "POST", `${path}/config`, {})).status).toBe(403);
	expect((await call(member, "POST", `${path}/permissions`, { ownerRoleGrants: [] })).status).toBe(403);
});

test("importing needs an importer grant and edit access to the target project", async () => {
	const { rid } = await createProfile();
	const own = project(member.id);
	const foreign = project(stranger.id);
	const importTo = (targetProjects: unknown) => call(member, "POST", `/profiles/${rid}/importToProjects`, { targetProjects });
	const available = async (projectRid: string) =>
		((await (await call(admin, "GET", `/profiles-for-project/${projectRid}`)).json()).profiles as { profileRid: string }[]).map((entry) => entry.profileRid);

	expect((await importTo([own])).status).toBe(403);
	await call(admin, "POST", `/profiles/${rid}/permissions`, { orgMarkings: [], ownerRoleGrants: [], viewerRoleGrants: [{ type: "user", user: { id: member.id } }] });
	expect((await importTo([own])).status).toBe(200);
	expect(await available(own)).toEqual([rid]);
	expect([403, 404]).toContain((await importTo([foreign])).status);
	expect(await available(foreign)).toEqual([]);
	expect((await importTo([])).status).toBe(400);
	await call(admin, "POST", `/profiles/${rid}/permissions`, { orgMarkings: [], ownerRoleGrants: [], viewerRoleGrants: [] });
	expect((await importTo([own])).status).toBe(403);
	await call(admin, "POST", `/profiles/${rid}/permissions`, { orgMarkings: [], ownerRoleGrants: [{ type: "user", user: { id: member.id } }], viewerRoleGrants: [] });
	expect((await importTo([own])).status).toBe(200);
});
