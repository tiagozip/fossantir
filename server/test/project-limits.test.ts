import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { dispatch, loadServices } from "../router";

const enrollment = `enrollment-${crypto.randomUUID()}`;
const limitPath = `/language-model-service/api/project-limits/enrollment/${enrollment}/project-limit`;
const overridePath = `/language-model-service/api/project-limits/enrollment/${enrollment}/user-group-override`;
const createOverrideV2 = `/language-model-service/api/project-limits/enrollment/${enrollment}/user-group-override/v2`;
const legacyLimitPath = `/control-panel/api/project-limits/enrollment/${enrollment}/project-limit`;
const call = async (method: string, path: string, body?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	const response = await dispatch(req, url, url.pathname);
	if (!response?.ok) throw new Error(`${method} ${path}: ${response?.status}`);
	return response;
};

test("ProjectLimitsService persists project limits through create, update, read, and delete", async () => {
	await loadServices();
	const created = await call("POST", limitPath, {
		maximumProjects: 20,
		reason: "initial",
	});
	expect(created?.status).toBe(201);
	expect(await created.json()).toMatchObject({
		maximumProjects: 20,
		enrollmentRid: enrollment,
	});
	const legacyRead = await (await call("GET", legacyLimitPath)).json();
	expect(legacyRead.projectLimit.maximumProjects).toBe(20);
	const updated = await call("PUT", limitPath, {
		maximumProjects: 25,
		reason: "growth",
	});
	expect(await updated.json()).toMatchObject({
		maximumProjects: 25,
		reason: "growth",
	});
	const read = await (await call("GET", limitPath)).json();
	expect(read.projectLimit.maximumProjects).toBe(25);
	const deleted = await call("DELETE", limitPath, {});
	expect((await deleted.json()).deleted.maximumProjects).toBe(25);
	expect((await (await call("GET", limitPath)).json()).projectLimit).toBeNull();
	const otherPath = `/language-model-service/api/project-limits/enrollment/${enrollment}-other/project-limit`;
	await call("POST", otherPath, { maximumProjects: 9 });
	expect((await (await call("GET", limitPath)).json()).projectLimit).toBeNull();
	expect((await (await call("GET", otherPath)).json()).projectLimit.maximumProjects).toBe(9);
	await call("DELETE", otherPath, {});
});

test("ProjectLimitsService persists v1 and v2 user group overrides", async () => {
	await loadServices();
	const [v1, v2] = await Promise.all([
		call("POST", overridePath, {
			groupRid: "group-a",
			maximumProjects: 3,
		}),
		call("POST", createOverrideV2, {
			groupRid: "group-b",
			maximumProjects: 7,
		}),
	]);
	const first = (await v1.json()) as { id: string };
	expect(first.id).toBeString();
	expect(v2?.status).toBe(201);
	const second = (await v2.json()) as { id: string; version: string };
	expect(second.version).toBe("v2");
	const updated = await call(
		"PUT",
		`/language-model-service/api/project-limits/enrollment/${enrollment}/user-group-override/${first.id}`,
		{
			maximumProjects: 4,
		},
	);
	expect(await updated.json()).toMatchObject({
		id: first.id,
		maximumProjects: 4,
		version: "v1",
	});
	const updatedV2 = await call(
		"PUT",
		`/language-model-service/api/project-limits/enrollment/${enrollment}/user-group-override/${second.id}/v2`,
		{ maximumProjects: 8 },
	);
	expect(await updatedV2.json()).toMatchObject({
		id: second.id,
		maximumProjects: 8,
		version: "v2",
	});
	const duplicateUrl = new URL(`http://localhost${overridePath}`);
	const duplicate = await dispatch(new Request(duplicateUrl, {
		method: "POST", headers: { "content-type": "application/json" },
		body: JSON.stringify({ id: first.id, maximumProjects: 99 }),
	}), duplicateUrl, duplicateUrl.pathname);
	if (!duplicate) throw new Error("missing duplicate response");
	expect(duplicate.status).toBe(409);
	expect((await duplicate.json()).errorName).toBe("LanguageModelService:UserGroupOverrideAlreadyExists");
	expect((await (await call("GET", limitPath)).json()).userGroupOverrides.find((entry: { id: string }) => entry.id === first.id).maximumProjects).toBe(4);
	const missingUrl = new URL(
		`http://localhost/language-model-service/api/project-limits/enrollment/${enrollment}/user-group-override/missing-id`,
	);
	const missing = await dispatch(
		new Request(missingUrl, { method: "PUT", body: "{}", headers: { "content-type": "application/json" } }),
		missingUrl,
		missingUrl.pathname,
	);
	if (!missing) throw new Error("missing not-found response");
	expect(missing.status).toBe(404);
	expect((await missing.json()).errorName).toBe("LanguageModelService:UserGroupOverrideNotFound");
	const deleted = await call("DELETE", overridePath, {
		userGroupOverrideId: first.id,
	});
	expect((await deleted.json()).deleted.id).toBe(first.id);
	const read = await (await call("GET", limitPath)).json();
	expect(read.userGroupOverrides).toMatchObject([{ id: second.id, maximumProjects: 8 }]);
	const persisted = await kvGet<{ userGroupOverrides: { id: string; maximumProjects: number }[] }>("project-limits", enrollment);
	expect(persisted?.userGroupOverrides).toMatchObject([{ id: second.id, maximumProjects: 8 }]);
	await call("DELETE", overridePath, { userGroupOverrideId: second.id });
	expect((await (await call("GET", limitPath)).json()).userGroupOverrides).toEqual([]);
});
