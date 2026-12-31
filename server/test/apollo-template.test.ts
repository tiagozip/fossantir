import { expect, test } from "bun:test";
import { fallbackUser, userContext } from "../lib/current-user";
import templates from "../services/apollo-template";

const call = async (method: string, path: string, value?: unknown, status = 200) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const response = await templates.handle({ path: url.pathname, url, method, req: new Request(url, { method }), body: async () => value });
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	expect(response.status).toBe(status);
	return status === 204 ? null : response.json();
};

test("templates persist, paginate, validate, apply, update and unapply across spaces", async () => {
	const space = crypto.randomUUID();
	const base = `/template/spaces/${space}/templates`;
	const first = await call("POST", base, { name: "service", replicas: 2 });
	const second = await call("POST", base, { name: "other" });
	const item = `${base}/${first.templateId}`;
	expect((await call("GET", item)).configuration.replicas).toBe(2);
	const page = await call("GET", `${base}?pageSize=1`);
	expect(page.templates.map((t: { templateId: string }) => t.templateId)).toEqual([first.templateId]);
	expect((await call("GET", `${base}?pageSize=1&pageToken=${page.nextPageToken}`)).templates[0].templateId).toBe(second.templateId);
	const batchPath = `/template/spaces/${space}/templates/batch-get`;
	expect((await call("POST", batchPath, { templateIds: [second.templateId, "absent"] })).templates.map((t: { templateId: string }) => t.templateId)).toEqual([second.templateId]);
	expect((await call("POST", `/template/spaces/${crypto.randomUUID()}/templates/batch-get`, { templateIds: [second.templateId] })).templates).toEqual([]);
	const editable = `/template/spaces/${space}/templates/${first.templateId}/editable`;
	expect(await call("GET", editable)).toMatchObject({ editable: true, templateId: first.templateId, version: 1 });
	await userContext.run({ ...fallbackUser, id: "another-owner", isAdmin: false }, async () => {
		expect((await call("GET", editable)).editable).toBe(false);
		await call("PUT", item, { name: "forbidden" }, 403);
	});
	const validate = `/template/spaces/${space}/templates/${first.templateId}/validate`;
	expect(await call("POST", validate, { targetSpaceIds: [5], version: 0 })).toMatchObject({ valid: false, errors: [{ message: "Invalid target space" }, { message: "Template version is out of date" }] });
	expect(await call("POST", validate, { targetSpaceIds: ["target"], version: 1 })).toMatchObject({ valid: true, errors: [], version: 1 });
	const applicationStatus = `/template/spaces/${space}/templates/${first.templateId}/application-status`;
	const applications = `/template/spaces/${space}/templates/${first.templateId}/applications`;
	expect(await call("GET", applicationStatus)).toEqual({ applications: [], applied: 0 });
	const applied = await call("POST", `/template/spaces/${space}/templates/${first.templateId}/apply`, { targetSpaceId: "target", replicas: 4 });
	expect(applied).toMatchObject({ targetSpaceId: "target", state: "APPLIED", templateVersion: 1, configuration: { name: "service", replicas: 4 } });
	expect(await call("GET", applicationStatus)).toEqual({ applications: [applied], applied: 1 });
	expect(await call("GET", applications)).toEqual({ applications: [applied] });
	const updated = await call("PUT", item, { name: "renamed", cpu: 8 });
	expect(updated.version).toBe(2);
	expect(await call("POST", validate, { targetSpaceIds: ["target"], version: 1 })).toMatchObject({ valid: false, version: 2 });
	const refreshed = await call("POST", `/template/spaces/${space}/templates/${first.templateId}/update-applications`, { targetSpaceId: "target" });
	expect(refreshed).toMatchObject({ applicationId: applied.applicationId, templateVersion: 2, configuration: { replicas: 4, cpu: 8 } });
	expect(await call("GET", applications)).toEqual({ applications: [refreshed] });
	const management = await call("POST", "/template/spaces/target/templates/replicas/management", { templateIds: [first.templateId] });
	expect(management.management).toContainEqual({ templateId: first.templateId, sourceSpaceId: space, applicationId: applied.applicationId });
	const unapplied = await call("POST", `/template/spaces/${space}/templates/${first.templateId}/unapply`, { targetSpaceId: "target" });
	expect(unapplied).toEqual({ ...refreshed, state: "UNAPPLIED" });
	expect(await call("GET", applicationStatus)).toEqual({ applications: [unapplied], applied: 0 });
	expect((await call("POST", "/template/spaces/target/templates/replicas/management", { templateIds: [first.templateId] })).management).toEqual([]);
	await call("DELETE", item, undefined, 204);
	await call("GET", item, undefined, 404);
});
