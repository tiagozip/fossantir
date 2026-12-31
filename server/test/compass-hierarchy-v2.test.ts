import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";
import { enrollmentRid } from "../lib/workspace-settings-store";
import { kvGet, kvSet } from "../db";
import { me } from "../lib/store";

beforeAll(async () => { await loadServices(); });
const call = async (path: string, method: string, data?: unknown) => {
	const url = new URL(`http://localhost/compass/api${path}`);
	const req = new Request(url, { method, headers: { "content-type": "application/json" }, ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
	const res = await dispatch(req, url, url.pathname);
	if (!res) throw new Error(`unhandled ${path}`);
	expect(res.status).toBe(200);
	return res.json();
};

test("namespace and project operations persist and resolve shared tree state", async () => {
	const suffix = crypto.randomUUID();
	const marking = `mark-${suffix}`;
	await kvSet("multipass-markings", "state", { markings: [{ id: marking, categoryId: "test", isDeleted: false, access: [me.id] }] });
	const first = await call("/hierarchy/v2/namespaces", "POST", { alias: `ns-${suffix}`, mavenGroup: "test.group", mavenGroupPrefix: "test", owningEnrollmentRid: enrollmentRid });
	const ns = first.resource.rid;
	const otherEnrollment = `enrollment-${suffix}`;
	const second = await call("/hierarchy/v2/namespaces-in-enrollment", "POST", { alias: `other-${suffix}`, owningEnrollmentRid: otherEnrollment, mavenGroupPrefix: `other.${suffix}` });
	expect(second.resource.rid).not.toBe(ns);
	const isolatedQuota = await call("/hierarchy/v2/batch/namespaces/quota", "PUT", [otherEnrollment]);
	expect(isolatedQuota[otherEnrollment].namespaceCount).toBe(1);
	await call("/hierarchy/v2/namespaces-in-enrollment", "POST", { alias: `third-${suffix}`, owningEnrollmentRid: otherEnrollment });
	const increasedQuota = await call("/hierarchy/v2/batch/namespaces/quota", "PUT", [otherEnrollment]);
	expect(increasedQuota[otherEnrollment].namespaceCount).toBe(2);
	const otherPrefixes = await call("/hierarchy/v2/batch/namespace/maven-group-prefix-for-enrollments", "POST", [otherEnrollment, "absent"]);
	expect(otherPrefixes.namespaceMavenGroupPrefixesForEnrollments).toEqual({ [otherEnrollment]: { mavenGroupPrefix: `other.${suffix}` } });
	const maven = await call("/hierarchy/v2/batch/namespace-rids-by-maven-group", "POST", ["test.group", "absent"]);
	expect(maven.namespaceRidsByMavenGroup["test.group"]).toContain(ns);
	expect(maven.namespaceRidsByMavenGroup.absent).toEqual([]);
	const prefixes = await call("/hierarchy/v2/batch/namespace/maven-group-prefix-for-enrollments", "POST", [enrollmentRid]);
	expect(prefixes.namespaceMavenGroupPrefixesForEnrollments[enrollmentRid].mavenGroupPrefix).toBe("test");
	const quota = await call("/hierarchy/v2/batch/namespaces/quota", "PUT", [enrollmentRid, "absent"]);
	expect(quota[enrollmentRid].namespaceCount).toBeGreaterThanOrEqual(1);
	expect(quota[enrollmentRid].namespaceLimit).toBeGreaterThan(quota[enrollmentRid].namespaceCount);
	expect(quota.absent).toBeUndefined();
	const updatedNs = await call(`/hierarchy/v2/namespaces/${ns}`, "PUT", { description: "updated namespace" });
	expect(updatedNs.resource.description).toBe("updated namespace");
	const changedGroup = `changed.${suffix}`;
	await call(`/hierarchy/v2/namespaces/${ns}`, "PUT", { mavenGroup: changedGroup });
	const changedMaven = await call("/hierarchy/v2/batch/namespace-rids-by-maven-group", "POST", ["test.group", changedGroup]);
	expect(changedMaven.namespaceRidsByMavenGroup["test.group"]).not.toContain(ns);
	expect(changedMaven.namespaceRidsByMavenGroup[changedGroup]).toEqual([ns]);
	const filesystem = await call(`/hierarchy/v2/namespaces/${ns}/fileSystemId`, "PUT", "fs-test");
	expect(filesystem.fileSystemId).toBe("fs-test");
	const hierarchy = await kvGet<Record<string, { fileSystemId: string }>>("compass", "hierarchy-v2");
	expect(hierarchy?.[ns].fileSystemId).toBe("fs-test");
	const readNamespaces = await call("/hierarchy/v2/batch/namespaces", "PUT", [ns]);
	expect(readNamespaces[ns].fileSystemId).toBe("fs-test");
	expect(readNamespaces[ns].resource.description).toBe("updated namespace");
	await call(`/hierarchy/v2/namespaces/${ns}/fileSystemId`, "PUT", "fs-replaced");
	const replacedFilesystem = await call("/hierarchy/v2/batch/namespaces", "PUT", { namespaceRids: [ns, second.resource.rid] });
	expect(replacedFilesystem[ns].fileSystemId).toBe("fs-replaced");
	expect(replacedFilesystem[second.resource.rid].fileSystemId).toBeUndefined();
	const generated = await call("/hierarchy/v2/generate-project-rid", "POST");
	expect(generated).toMatch(/^ri\.compass\.main\.folder\./);
	const reservation = await kvGet<{ generatedBy: string }>("compass-project-rid-reservations", generated);
	expect(reservation?.generatedBy).toBe(me.id);
	const anotherGenerated = await call("/hierarchy/v2/generate-project-rid", "POST");
	expect(anotherGenerated).not.toBe(generated);
	expect(await kvGet("compass-project-rid-reservations", anotherGenerated)).toMatchObject({ generatedBy: me.id });
	const made = await call("/hierarchy/v2/projects", "POST", { projectRid: generated, namespaceRid: ns, name: `project-${suffix}`, markingIds: [marking], roleGrants: { "compass:manage": [{ type: "USER", id: me.id }] } });
	const project = made.resource.rid;
	expect(project).toBe(generated);
	const service = await call("/hierarchy/v2/service-projects", "POST", { namespaceRid: ns, name: `service-${suffix}` });
	const serviceRid = service.resource.rid;
	expect(service.isServiceProject).toBe(true);
	const update = await call(`/hierarchy/v2/projects/${project}`, "PUT", { description: "new description", roleGrantPatches: [{ operation: "ADD", roleGrant: { role: "viewer", principal: { type: "USER", id: "bob" } } }] });
	expect(update.resource.description).toBe("new description");
	const serviceUpdate = await call(`/hierarchy/v2/service-projects/${serviceRid}`, "PUT", { description: "service description" });
	expect(serviceUpdate.resource.description).toBe("service description");
	for (const path of ["/hierarchy/v2/batch/projects", "/hierarchy/v2/batch/projects-v3"]) {
		const result = await call(path, "PUT", { rids: [project, serviceRid, "missing"] });
		expect(result[project].resource.description).toBe("new description");
		expect(result[serviceRid].isServiceProject).toBe(true);
		expect(result.missing).toBeUndefined();
	}
	const namespaces = await call("/hierarchy/v2/batch/namespaces/resources", "PUT", [project, serviceRid, second.resource.rid, "missing"]);
	expect(namespaces).toEqual({ [project]: ns, [serviceRid]: ns, [second.resource.rid]: second.resource.rid });
	const isolatedNamespaces = await call("/hierarchy/v2/batch/namespaces/resources", "PUT", { resourceRids: [serviceRid] });
	expect(isolatedNamespaces).toEqual({ [serviceRid]: ns });
	const child = await call("/folders", "POST", { parentId: project, name: `child-${suffix}` });
	const grandchild = await call("/folders", "POST", { parentId: child.rid, name: `grandchild-${suffix}` });
	const descendantNamespaces = await call("/hierarchy/v2/batch/namespaces/resources", "PUT", { resourceRids: [child.rid, grandchild.rid, "missing"] });
	expect(descendantNamespaces).toEqual({ [child.rid]: ns, [grandchild.rid]: ns });
	await call(`/hierarchy/v2/namespaces/${second.resource.rid}`, "PUT", { mavenGroupPrefix: `revised.${suffix}` });
	const revisedPrefixes = await call("/hierarchy/v2/batch/namespace/maven-group-prefix-for-enrollments", "POST", { enrollmentRids: [otherEnrollment] });
	expect(revisedPrefixes.namespaceMavenGroupPrefixesForEnrollments).toEqual({ [otherEnrollment]: { mavenGroupPrefix: `revised.${suffix}` } });
	const projects = await call("/hierarchy/v2/batch/resources/projects", "PUT", [project, ns]);
	expect(projects[project]).toBe(project);
	expect(projects[ns]).toBeUndefined();
	const enrollments = await call("/hierarchy/v2/batch/resources/enrollments", "PUT", [project, "missing"]);
	expect(enrollments[project]).toBe(enrollmentRid);
	expect(enrollments.missing).toBeUndefined();
	const all = await call("/hierarchy/v2/roles/all", "POST", [project, "missing"]);
	expect(all[project].some((grant: {role: string}) => grant.role === "viewer")).toBe(true);
	expect(all.missing).toBeUndefined();
	const grants = await call("/hierarchy/v2/roles/effective/grants", "PUT", [project]);
	expect(grants.effectiveRoleGrants[project]).toEqual(all[project]);
	const principals = await call("/hierarchy/v2/roles/effective/principals", "PUT", [project]);
	expect(principals.effectiveRoles[project]).toContain("compass:manage");
	const bob = await call("/hierarchy/v2/roles/effective/principals", "PUT", { rids: [project], principals: [{ type: "USER", id: "bob" }] });
	expect(bob.effectiveRoles[project]).toContain("viewer");
	const configPath = `/hierarchy/v2/project-access-request-configuration/${project}`;
	await call(configPath, "PUT", { groupsBlockedFromAccessRequestsPatches: [{ groupId: "g1", patchOperation: "ADD" }, { groupId: "g2", patchOperation: "ADD" }] });
	const configuration = await call(configPath, "PUT", { groupsBlockedFromAccessRequestsPatches: [{ groupId: "g1", patchOperation: "REMOVE" }] });
	expect(configuration.accessRequestConfiguration.groupsBlockedFromAccessRequests).toEqual(["g2"]);
	const storedConfiguration = await kvGet<Record<string, { accessRequestConfiguration: { groupsBlockedFromAccessRequests: string[] } }>>("compass", "hierarchy-v2");
	expect(storedConfiguration?.[project].accessRequestConfiguration.groupsBlockedFromAccessRequests).toEqual(["g2"]);
	const duplicateConfiguration = await call(configPath, "PUT", { groupsBlockedFromAccessRequestsPatches: [{ groupId: "g2", patchOperation: "ADD" }, { groupId: "absent", patchOperation: "REMOVE" }] });
	expect(duplicateConfiguration.accessRequestConfiguration.groupsBlockedFromAccessRequests).toEqual(["g2"]);
	const serviceConfiguration = await call(`/hierarchy/v2/project-access-request-configuration/${serviceRid}`, "PUT", { groupsBlockedFromAccessRequestsPatches: [{ groupId: "service-only", patchOperation: "ADD" }] });
	expect(serviceConfiguration.accessRequestConfiguration.groupsBlockedFromAccessRequests).toEqual(["service-only"]);
	expect((await call(configPath, "PUT", {})).accessRequestConfiguration.groupsBlockedFromAccessRequests).toEqual(["g2"]);
	const patched = await call(`/hierarchy/v2/namespaces/${ns}`, "PUT", { organizationMarkingPatches: [{ markingId: marking, patchOperation: "ADD" }] });
	expect(patched.resource.organizationMarkings).toContain(marking);
	const keepMarking = `keep-${suffix}`;
	const siblingMarking = `sibling-${suffix}`;
	await kvSet("multipass-markings", "state", {
		markings: [
			{ id: marking, categoryId: "test", isDeleted: false, access: [me.id] },
			{ id: keepMarking, categoryId: "test", isDeleted: false, access: [me.id] },
			{ id: siblingMarking, categoryId: "test", isDeleted: false, access: [me.id] },
		],
	});
	await call(`/hierarchy/v2/projects/${project}`, "PUT", { markingIds: [marking, keepMarking] });
	await call(`/hierarchy/v2/service-projects/${serviceRid}`, "PUT", { markingIds: [siblingMarking] });
	const inherited = await call(`/hierarchy/v2/projects/${project}/all-conjunctive-markings`, "GET");
	expect(inherited).toEqual(expect.arrayContaining([marking, keepMarking]));
	expect(inherited).not.toContain(siblingMarking);
	const siblingMarkings = await call(`/hierarchy/v2/projects/${serviceRid}/all-conjunctive-markings`, "GET");
	expect(siblingMarkings).toEqual(expect.arrayContaining([marking, siblingMarking]));
	expect(siblingMarkings).not.toContain(keepMarking);
	await kvSet("multipass-markings", "state", {
		markings: [
			{ id: marking, categoryId: "test", isDeleted: true, access: [] },
			{ id: keepMarking, categoryId: "test", isDeleted: false, access: [me.id] },
			{ id: siblingMarking, categoryId: "test", isDeleted: false, access: [me.id] },
		],
	});
	const removed = await call(`/hierarchy/v2/projects/${project}/remove-deleted-organization-markings`, "PUT");
	expect(removed.resource.organizationMarkings).toEqual([keepMarking]);
	const readProjects = await call("/hierarchy/v2/batch/projects", "PUT", [project]);
	expect(readProjects[project].projectAccessMarkings).toEqual([keepMarking]);
	const unchangedSibling = await call("/hierarchy/v2/batch/projects", "PUT", [serviceRid]);
	expect(unchangedSibling[serviceRid].projectAccessMarkings).toEqual([siblingMarking]);
});
