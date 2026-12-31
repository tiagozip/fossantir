import { expect, test } from "bun:test";
import { pg } from "../db";
import { fallbackUser, userContext } from "../lib/current-user";
import { enrollmentRid } from "../lib/workspace-settings-store";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

const call = async (method: string, path: string, body?: unknown) => {
	const fullPath = path.startsWith("/vector/api/") ? path : `/vector/api${path}`;
	const url = new URL(`http://localhost${fullPath}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: body === undefined || method === "GET" ? undefined : JSON.stringify(body),
	});
	const response = await dispatch(req, url, url.pathname);
	expect(response).toBeDefined();
	expect(response?.status).toBeLessThan(300);
	if (response?.status === 204) return undefined;
	return response?.json();
};

test("profile lifecycle persists configuration, permissions, imports and versions", async () => {
	await loadServices();
	const projectRid = `ri.compass.main.project.profile-${crypto.randomUUID()}`;
	resources.push({
		rid: projectRid,
		name: "Profile project",
		type: "compass-project",
		parent: "ri.compass.main.folder.home",
		createdBy: "test",
		createdAt: new Date().toISOString(),
		updatedAt: new Date().toISOString(),
	});
	const created = await call("POST", `/enrollment-profiles/${enrollmentRid}`, {
		name: "Python profile",
		projectRid,
	});
	const profileRid = created.rid as string;
	const enrollmentProfiles = await call("GET", `/enrollment-profiles/${enrollmentRid}`);
	expect(enrollmentProfiles.values.some((profile: { rid: string }) => profile.rid === profileRid)).toBe(true);
	const standalone = await call("POST", "/profiles", { name: "Standalone profile", projectRid });
	expect((await call("GET", `/profiles/${standalone.rid}`)).name).toBe("Standalone profile");

	const read = await call("GET", `/profiles/${encodeURIComponent(profileRid)}`);
	expect(read.name).toBe("Python profile");
	const configured = await call("POST", `/profiles/${encodeURIComponent(profileRid)}/config`, {
		pythonVersion: "3.11",
	});
	expect(configured.config.pythonVersion).toBe("3.11");
	const permitted = await call("POST", `/profiles/${encodeURIComponent(profileRid)}/permissions`, {
		viewerRoleGrants: ["everyone"],
	});
	expect(permitted.permissions.viewerRoleGrants).toEqual(["everyone"]);

	const imported = await call("POST", `/profiles/${encodeURIComponent(profileRid)}/importToProjects`, {
		projectRids: [projectRid],
	});
	expect(imported.values[0].projectRid).toBe(projectRid);
	const forProject = await call("GET", `/profiles-for-project/${encodeURIComponent(projectRid)}`);
	expect(forProject.values.some((profile: { rid: string }) => profile.rid === profileRid)).toBe(true);
	const unavailable = await call("GET", `/profiles/${encodeURIComponent(profileRid)}/projects-without-import-permissions`);
	expect(unavailable.projects).toEqual([]);

	const defaultProfile = await call("PUT", `/enrollment-profiles/${enrollmentRid}/default-new-profile`, {
		rid: profileRid,
	});
	expect(defaultProfile.rid).toBe(profileRid);
	const defaultRead = await call("GET", `/enrollment-profiles/${enrollmentRid}/default-new-profile`);
	expect(defaultRead.rid).toBe(profileRid);
	const versions = await call("POST", `/profile/${encodeURIComponent(profileRid)}/versions`, {});
	expect(versions.values.length).toBeGreaterThanOrEqual(3);

	const access = await call("GET", `/access/${enrollmentRid}/enrollment-profile-manager`);
	expect(access).toBe(true);
	expect(await call("GET", "/access/unknown-enrollment/enrollment-profile-manager")).toBe(false);
	const nonManager = { ...fallbackUser, id: crypto.randomUUID(), isAdmin: false, roles: [] };
	const nonManagerAccess = await userContext.run(nonManager, () =>
		call("GET", `/access/${enrollmentRid}/enrollment-profile-manager`),
	);
	expect(nonManagerAccess).toBe(false);
	const artifactsPath = "/vector/api/artifacts-backed-profiles-enabled";
	const noArtifacts = await call("GET", artifactsPath);
	expect(noArtifacts).toBe(false);
	const requiredEmpty = await call("GET", "/required-backing-repos");
	expect(requiredEmpty.repositories).toEqual([]);
	const repoRid = `ri.artifacts.main.repository.${crypto.randomUUID()}`;
	await pg`insert into artifacts_repositories (rid, backing_rids, created_by) values (${repoRid}, ${[] as string[]}, 'test')`;
	const artifacts = await call("GET", artifactsPath);
	expect(artifacts).toBe(true);
	const required = await call("GET", "/required-backing-repos");
	expect(required.repositories).toContain(repoRid);

	await call("DELETE", `/profiles/${encodeURIComponent(profileRid)}`);
	const missingUrl = new URL(`http://localhost/vector/api/profiles/${encodeURIComponent(profileRid)}`);
	const missing = await dispatch(new Request(missingUrl, { method: "GET" }), missingUrl, missingUrl.pathname);
	expect(missing?.status).toBe(404);
});
