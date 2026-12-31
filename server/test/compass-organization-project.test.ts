import { beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { kvGet, kvSet } from "../db";
import { setFavorite, state } from "../lib/compass-state";
import { byRid, org, resources } from "../lib/store";
import { dispatch, loadServices } from "../router";
import { currentUser, fallbackUser, userContext } from "../lib/current-user";

beforeAll(async () => { await loadServices(); });
const call = async (path: string, method = "GET", data?: unknown) => {
	const url = new URL(`http://localhost${path.startsWith("/compass/api/") ? path : `/compass/api${path}`}`);
	const req = new Request(url, { method, headers: { "content-type": "application/json" }, ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
	const response = await dispatch(req, url, url.pathname);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	expect(response.status).toBeGreaterThanOrEqual(200);
	expect(response.status).toBeLessThan(300);
	return response;
};
const dispatchAs = async (method: string, path: string, data?: unknown) => {
	const url = new URL(path, "http://localhost");
	const response = await dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, ...(data === undefined ? {} : { body: JSON.stringify(data) }) }), url, url.pathname);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};
const json = async (path: string, method = "GET", data?: unknown) => (await call(path, method, data)).json();

test("organization and project hierarchy operations share persisted state", async () => {
	const suffix = crypto.randomUUID();
	const createdOrg = await json("/hierarchy/organizations", "POST", { name: `Org ${suffix}`, description: "created" });
	const orgRid = createdOrg.rid;
	expect(createdOrg.description).toBe("created");
	const updatedOrg = await json(`/hierarchy/organizations/${orgRid}`, "POST", { name: `Updated ${suffix}` });
	expect(updatedOrg.name).toBe(`Updated ${suffix}`);
	expect(updatedOrg.description).toBe("created");
	expect(await kvGet("compass-organization-info", orgRid)).toMatchObject({ name: `Updated ${suffix}`, description: "created" });
	expect((await json(`/hierarchy/organizations/${orgRid}`)).rid).toBe(orgRid);
	expect((await json("/hierarchy/organizations")).some((item: { rid: string }) => item.rid === orgRid)).toBe(true);
	const orgBatch = await json("/batch/hierarchy/organizations", "POST", [orgRid]);
	expect(orgBatch[orgRid].name).toBe(`Updated ${suffix}`);
	const selectedOrganizations = await json("/batch/hierarchy/organizations", "POST", [orgRid, "missing", orgRid]);
	expect(Object.keys(selectedOrganizations)).toEqual([orgRid]);
	expect(selectedOrganizations[orgRid].description).toBe("created");
	expect(await json("/hierarchy/organization-rids")).toContain(orgRid);

	const namespace = await json("/folders", "POST", { name: `namespace-${suffix}`, parentId: "ri.compass.main.folder.0" });
	const project = await json("/hierarchy/projects", "POST", { name: `Alpha ${suffix}`, namespaceRid: namespace.rid, organizationRid: orgRid, fileSystemId: `fs-${suffix}`, roleSets: ["project-role-set"] });
	const projectRid = project.resource.rid;
	expect(byRid(projectRid)?.organization).toBe(orgRid);
	const service = await json("/hierarchy/service-projects", "POST", { name: `Service ${suffix}`, namespaceRid: namespace.rid, organizationRid: orgRid });
	const serviceRid = service.resource.rid;
	expect(service.isServiceProject).toBe(true);

	expect(await json(`/hierarchy/organizations/${orgRid}/project-rids`)).toEqual(expect.arrayContaining([projectRid, serviceRid]));
	expect((await json(`/hierarchy/organizations/${orgRid}/projects`)).map((item: { resource: { rid: string } }) => item.resource.rid)).toContain(projectRid);
	const all = await json("/hierarchy/organizations/all-projects");
	const allEntry = all.values.find((item: { organization: { rid: string } }) => item.organization.rid === orgRid);
	expect(allEntry.projects).toHaveLength(2);
	expect(allEntry.organization.resource).toMatchObject({ rid: namespace.rid, name: `namespace-${suffix}` });
	expect(allEntry.organization.resource.operations).toContain("compass:create-project");
	const namespaceProjects = await json(`/hierarchy/namespaces/${namespace.rid}/project-rids?pageSize=1`);
	expect(namespaceProjects.values).toHaveLength(1);
	expect(namespaceProjects.nextPageToken).toBe("1");
	const nextProjects = await json(`/hierarchy/namespaces/${namespace.rid}/project-rids?pageSize=1&pageToken=${namespaceProjects.nextPageToken}`);
	expect([...namespaceProjects.values, ...nextProjects.values].sort()).toEqual([projectRid, serviceRid].sort());
	expect(nextProjects.nextPageToken).toBeNull();

	const batch = await json("/batch/hierarchy/projects", "POST", [projectRid]);
	expect(batch[projectRid].project.resource.name).toBe(`Alpha ${suffix}`);
	await kvSet("multipass-markings", "state", { markings: [{ id: "mark-a", categoryId: "test", isDeleted: false, access: [currentUser().id] }, { id: "mark-b", categoryId: "test", isDeleted: false, access: [currentUser().id] }] });
	const updated = await json(`/hierarchy/projects/${projectRid}`, "POST", { description: "updated", markingPatches: [{ markingId: "mark-a", patchOperation: "ADD" }] });
	expect(updated.resource.description).toBe("updated");
	expect(updated.resource.organizationMarkings).toContain("mark-a");
	const serviceUpdated = await json(`/hierarchy/service-projects/${serviceRid}`, "POST", { owner: "platform", description: "managed service" });
	expect(serviceUpdated.owner).toBe("platform");
	expect(serviceUpdated.resource.description).toBe("managed service");
	expect((await json(`/hierarchy/projects/${projectRid}`)).resource.description).toBe("updated");

	const fileSystems = await json("/batch/projectFileSystemId", "POST", [projectRid, "missing"]);
	expect(fileSystems.ridToFileSystemId).toEqual({ [projectRid]: `fs-${suffix}` });
	const roleSets = await json("/compass/api/roleSets", "PUT", [projectRid, serviceRid, "missing"]);
	expect(roleSets.resourceRoleSets).toEqual({ [projectRid]: ["project-role-set"], [serviceRid]: [] });
	await json(`/hierarchy/projects/${projectRid}`, "POST", { roleSets: ["replacement-role-set"] });
	expect((await json("/compass/api/roleSets", "PUT", [projectRid])).resourceRoleSets[projectRid]).toEqual(["replacement-role-set"]);
	const dryRun = await json("/compass/api/convertExistingProjects?isDryRun=true", "POST", [projectRid, "missing"]);
	expect(dryRun.convertedProjectRids).toEqual([projectRid]);
	expect((await kvGet<Record<string, Record<string, unknown>>>("compass", "hierarchy-v2"))?.[projectRid].converted).toBeUndefined();
	const converted = await json("/compass/api/convertExistingProjects", "POST", [projectRid, "missing"]);
	expect(converted.convertedProjectRids).toEqual([projectRid]);
	const storedProjects = await kvGet<Record<string, Record<string, unknown>>>("compass", "hierarchy-v2");
	expect(storedProjects?.[projectRid].converted).toBe(true);

	const scope = await json(`/hierarchy/projects/${projectRid}/scope`);
	expect(scope).toMatchObject({ projectRid, namespaceRid: namespace.rid, organizationRid: orgRid });
	const scopes = await json("/hierarchy/projects/scope", "POST", [namespace.rid, projectRid]);
	expect(scopes[projectRid]).toBe(projectRid);
	const enclosing = await json(`/hierarchy/resources/${projectRid}/project`);
	expect(enclosing.project.resource.rid).toBe(projectRid);
	const locations = await json("/ui/batch/resources/location", "POST", [projectRid, namespace.rid]);
	expect(locations[projectRid].projectRid).toBe(projectRid);
	expect(locations[projectRid].path.at(-1)).toMatchObject({ rid: projectRid, type: "PROJECT" });
	expect(locations[projectRid].path.at(-2).rid).toBe(namespace.rid);

	const importedFolder = await json("/folders", "POST", { name: `import-${suffix}`, parentId: "ri.compass.main.folder.0" });
	const imported = await json(`/hierarchy/projects/${projectRid}/imports`, "POST", { requests: [{ resourceRid: importedFolder.rid }] });
	expect(imported.values).toContain(importedFolder.rid);
	const imports = await json(`/hierarchy/projects/${projectRid}/imports`);
	expect(imports.values[0].resource.rid).toBe(importedFolder.rid);
	const persistedImports = await kvGet<{ imports: Record<string, string[]> }>("compass", "state");
	expect(persistedImports?.imports[projectRid]).toEqual([importedFolder.rid]);
	const duplicateImports = await json(`/hierarchy/projects/${projectRid}/imports`, "POST", { requests: [{ resourceRid: importedFolder.rid }, { resourceRid: "missing" }, { resourceRid: projectRid }] });
	expect(duplicateImports.values).toEqual([importedFolder.rid]);

	const movedFolder = await json("/folders", "POST", { name: `move-${suffix}`, parentId: "ri.compass.main.folder.0" });
	const beforeMove = await json("/ui/batch/resources/location", "POST", [movedFolder.rid]);
	expect(beforeMove[movedFolder.rid].projectRid).toBeNull();
	await json(`/folders/${projectRid}/children`, "POST", { children: [movedFolder.rid] });
	expect(byRid(movedFolder.rid)?.parent).toBe(projectRid);
	const afterMove = await json("/ui/batch/resources/location", "POST", [movedFolder.rid]);
	expect(afterMove[movedFolder.rid].projectRid).toBe(projectRid);
	expect(afterMove[movedFolder.rid].path.at(-2).rid).toBe(projectRid);
	const descendantProjects = await json("/batch/hierarchy/projects", "POST", [movedFolder.rid, serviceRid, "missing"]);
	expect(Object.keys(descendantProjects).sort()).toEqual([movedFolder.rid, serviceRid].sort());
	expect(descendantProjects[serviceRid].organization.resource.rid).toBe(namespace.rid);
	expect(descendantProjects[movedFolder.rid].project.resource.rid).toBe(projectRid);
	expect(descendantProjects[movedFolder.rid].organization.rid).toBe(orgRid);
	expect(descendantProjects[serviceRid].project.isServiceProject).toBe(true);
	const selectedLocations = await json("/ui/batch/resources/location", "POST", [movedFolder.rid, "missing"]);
	expect(Object.keys(selectedLocations)).toEqual([movedFolder.rid]);
	expect(selectedLocations[movedFolder.rid].path.at(-1).rid).toBe(movedFolder.rid);
	expect((await json(`/hierarchy/namespaces/${movedFolder.rid}/project-rids`)).values).toEqual([]);

	await call(`/contact-information/${projectRid}`, "PUT", { email: `${suffix}@example.test` });
	expect(await kvGet("compass-project-contact", projectRid)).toEqual({ email: `${suffix}@example.test` });
	expect((await json(`/hierarchy/projects/${projectRid}/imports`)).values.length).toBe(1);
	expect((await json(`/hierarchy/resources/${projectRid}/project`)).project.contactInformation).toEqual({ email: `${suffix}@example.test` });
	await call(`/contact-information/${projectRid}`, "PUT", { email: `updated-${suffix}@example.test`, owner: "catalog" });
	expect((await json(`/hierarchy/projects/${projectRid}`)).contactInformation).toEqual({ email: `updated-${suffix}@example.test`, owner: "catalog" });
	await call(`/contact-information/${projectRid}`, "DELETE");
	expect((await json(`/hierarchy/resources/${projectRid}/project`)).project.contactInformation).toBeNull();
	expect(await kvGet("compass-project-contact", projectRid)).toBeUndefined();

	const marked = await json(`/markings/${projectRid}`, "POST", { markingPatches: [{ markingId: "mark-b", patchOperation: "ADD" }] });
	expect(marked.organizationMarkings).toContain("mark-b");
	const unmarked = await json(`/markings/${projectRid}`, "POST", { markingPatches: [{ markingId: "mark-b", patchOperation: "REMOVE" }] });
	expect(unmarked.organizationMarkings).not.toContain("mark-b");
	expect(unmarked.organizationMarkings).toContain("mark-a");
	const roleInput = { grantPatches: [{ patchOperation: "ADD", roleGrant: { role: "viewer", principal: { type: "USER", id: `user-${suffix}` } } }] };
	const roles = await json(`/roles/${projectRid}`, "POST", roleInput);
	expect(roles.grants.some((grant: { role: string }) => grant.role === "viewer")).toBe(true);
	const serviceRoles = await json(`/roles/service-projects/${serviceRid}`, "POST", roleInput);
	expect(serviceRoles.grants.some((grant: { role: string }) => grant.role === "viewer")).toBe(true);
	const removedServiceRoles = await json(`/roles/service-projects/${serviceRid}`, "POST", { grantPatches: [{ patchOperation: "REMOVE", roleGrant: roleInput.grantPatches[0].roleGrant }] });
	expect(removedServiceRoles.grants.some((grant: { principal: { id: string } }) => grant.principal.id === `user-${suffix}`)).toBe(false);
	expect((await json(`/hierarchy/projects/${serviceRid}`)).roleGrants.some((grant: { principal: { id: string } }) => grant.principal.id === `user-${suffix}`)).toBe(false);
	expect((await json(`/hierarchy/projects/${projectRid}`)).roleGrants.some((grant: { principal: { id: string } }) => grant.principal.id === `user-${suffix}`)).toBe(true);
	const disabled = await json(`/roles/${projectRid}`, "POST", { disableInheritedPermissions: true, disableInheritedPermissionsForPrincipals: [] });
	expect(disabled.disableInheritedPermissionsType).toBe("ALL");
	const removedInherited = await json(`/roles/${projectRid}/remove-disable-inherited-permissions`, "POST");
	expect(removedInherited.disableInheritedPermissionsType).toBe("NONE");
	expect(await kvGet("compass-role-inheritance", projectRid)).toEqual({ disableInheritedPermissionsType: "NONE", disableInheritedPermissionsForPrincipals: [] });
	await call("/roles/v2/bulk", "POST", { updates: [{ rid: projectRid, grantPatches: [{ patchOperation: "ADD", roleGrant: { role: "editor", principal: { type: "USER", id: `editor-${suffix}` } } }] }] });
	expect(state.roleGrants[projectRid].some((grant) => grant.role === "editor")).toBe(true);

	setFavorite(projectRid, true);
	const favorites = await json("/hierarchy/projects/favorites");
	expect(favorites.some((item: { resource: { rid: string } }) => item.resource.rid === projectRid)).toBe(true);
	const search = await json("/search/projects", "POST", { query: suffix, organizations: [orgRid], pageSize: 10, directRoleGrantPrincipalIds: {}, decorations: [], tags: [], roles: [] });
	expect(search.values.map((item: { resource: { rid: string } }) => item.resource.rid)).toEqual(expect.arrayContaining([projectRid, serviceRid]));
	expect((await json("/search/projects", "POST", { query: `Alpha ${suffix}`, organizations: [orgRid] })).values.map((item: { resource: { rid: string } }) => item.resource.rid)).toEqual([projectRid]);
	expect((await json("/search/projects", "POST", { query: suffix, organizations: [org.rid] })).values).toEqual([]);
	expect(org.rid).not.toBe(orgRid);
	const firstPage = await json("/search/projects", "POST", { query: suffix, organizations: [orgRid], pageSize: 1 });
	expect(firstPage.values).toHaveLength(1);
	expect(firstPage.nextPageToken).toBe("1");
	const secondPage = await json("/search/projects", "POST", { query: suffix, organizations: [orgRid], pageSize: 1, pageToken: firstPage.nextPageToken });
	expect(secondPage.nextPageToken).toBeNull();
	expect([...firstPage.values, ...secondPage.values].map((item: { resource: { rid: string } }) => item.resource.rid).sort()).toEqual([projectRid, serviceRid].sort());
});

test("group members only list the projects of the requested organization", async () => {
	const suffix = crypto.randomUUID();
	const { rid: orgRid } = await json("/hierarchy/organizations", "POST", { name: `Members ${suffix}` });
	const namespace = await json("/folders", "POST", { name: `members-${suffix}`, parentId: "ri.compass.main.folder.0" });
	const project = await json("/hierarchy/projects", "POST", { name: `Members ${suffix}`, namespaceRid: namespace.rid, organizationRid: orgRid, fileSystemId: `fs-${suffix}`, roleSets: ["project-role-set"] });
	const members = await json("/batch/groups/members", "POST", [orgRid, org.rid, "ri.multipass..organization.unknown"]);
	expect(members[orgRid].projects).toEqual([project.resource.rid]);
	expect(members[org.rid].projects).not.toContain(project.resource.rid);
	expect(members["ri.multipass..organization.unknown"].projects).toEqual([]);
});

test("project search sorts and filters by direct role grants", async () => {
	const suffix = crypto.randomUUID();
	const namespace = await json("/folders", "POST", { name: `sort-${suffix}`, parentId: "ri.compass.main.folder.0" });
	const principal = `principal-${suffix}`;
	const make = async (name: string, roleGrants = {}) => (await json("/hierarchy/projects", "POST", { name: `${name} ${suffix}`, namespaceRid: namespace.rid, roleGrants })).resource.rid as string;
	const beta = await make("beta", { "compass:edit": [{ type: "USER", id: principal }] });
	const alpha = await make("Alpha", { "compass:view": [{ type: "USER", id: principal }] });
	const gamma = await make("gamma");
	const search = async (input: Record<string, unknown>) => (await json("/search/projects", "POST", { query: suffix, organizations: [], tags: [], roles: [], directRoleGrantPrincipalIds: {}, ...input })).values.map((item: { resource: { rid: string } }) => item.resource.rid);
	expect(await search({ sort: { field: "NAME", direction: "ASC" } })).toEqual([alpha, beta, gamma]);
	expect(await search({ sort: { field: "NAME", direction: "DESC" } })).toEqual([gamma, beta, alpha]);
	expect(await search({ sort: { field: "NAME", direction: "ASC" }, directRoleGrantPrincipalIds: { [principal]: [] } })).toEqual([alpha, beta]);
	expect(await search({ directRoleGrantPrincipalIds: { [principal]: ["compass:edit"] } })).toEqual([beta]);
	expect(await search({ directRoleGrantPrincipalIds: { [`other-${suffix}`]: [] } })).toEqual([]);
	expect(await search({ tags: ["ri.compass.main.tag.unused"] })).toEqual([]);
});

test("a resource outside any project has no enclosing project body", async () => {
	const folder = await json("/folders", "POST", { name: `loose-${crypto.randomUUID()}`, parentId: "ri.compass.main.folder.0" });
	expect((await call(`/hierarchy/resources/${folder.rid}/project`)).status).toBe(204);
});

test("project listings and writes hide projects of another organization", async () => {
	const suffix = crypto.randomUUID();
	const mine = createOrganization(`Mine ${suffix}`);
	const theirs = createOrganization(`Theirs ${suffix}`);
	const person = await createUser({ username: `org-project-${suffix}` });
	setOrganizationMembers(mine.rid, [person.id]);
	const now = new Date().toISOString();
	const add = (name: string, organization: string) => {
		const rid = `ri.compass.main.folder.${crypto.randomUUID()}`;
		resources.push({ rid, type: "compass-project", name: `${name} ${suffix}`, description: "", parent: "ri.compass.main.folder.0", organization, markings: [], createdBy: person.id, createdAt: now, updatedAt: now });
		return rid;
	};
	const visible = add("visible", mine.rid);
	const hidden = add("hidden", theirs.rid);
	const request = { query: suffix, organizations: [] };
	const names = (body: { values: { resource: { rid: string } }[] }) => body.values.map((item) => item.resource.rid).sort();
	expect(names(await json("/search/projects", "POST", request))).toEqual([visible, hidden].sort());
	await userContext.run({ ...fallbackUser, id: person.id, username: person.username, isAdmin: false }, async () => {
		expect(names(await json("/search/projects", "POST", request))).toEqual([visible]);
		expect(JSON.stringify(await json("/hierarchy/organizations/all-projects"))).not.toContain(hidden);
		const locations = await dispatchAs("GET", "/marketplace/api/block-installation/install-location");
		const text = await locations.text();
		expect(text).toContain(visible);
		expect(text).not.toContain(hidden);
		expect((await dispatchAs("PUT", `/compass/api/contact-information/${hidden}`, { email: "x@example.test" })).status).toBeGreaterThanOrEqual(403);
		expect((await dispatchAs("POST", `/compass/api/markings/${hidden}`, { markingPatches: [] })).status).toBeGreaterThanOrEqual(403);
	});
	expect(await kvGet("compass-project-contact", hidden)).toBeUndefined();
});
