import { beforeAll, expect, test } from "bun:test";
import { pg } from "../db";
import { administration, saveAdministration } from "../lib/authentication-providers";
import { getProvider } from "../lib/accounts";
import { fallbackUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";
import { editEnrollments, readEnrollments } from "../lib/enrollment-store";
import { enrollmentRid } from "../lib/workspace-settings-store";

beforeAll(loadServices);

const call = async (method: string, path: string, payload?: unknown) => {
	const url = new URL(path, "http://localhost");
	const req = new Request(url, { method, body: payload === undefined ? undefined : JSON.stringify(payload), headers: payload === undefined ? undefined : { "content-type": "application/json" } });
	const response = await dispatch(req, url, url.pathname);
	if (!response) throw new Error(`No handler for ${path}`);
	return { status: response.status, body: response.status === 204 ? undefined : await response.json() };
};

test("configuration versions and published enrollment attributes round trip", async () => {
	const providerRid = `ri.multipass..authentication-provider.${crypto.randomUUID()}`;
	const id = providerRid.split(".").at(-1) as string;
	const secondEnrollment = `ri.control-panel.main.enrollment.${crypto.randomUUID()}`;
	const otherId = crypto.randomUUID();
	const otherRid = `ri.multipass..authentication-provider.${otherId}`;
	const template = (await readEnrollments()).enrollments[enrollmentRid];
	await editEnrollments(async ({ enrollments }) => {
		enrollments[secondEnrollment] = { ...template, rid: secondEnrollment, enrollmentRid: secondEnrollment };
		return true;
	});
	await pg`insert into auth_providers (id, type, display_name, enabled) values (${id}, 'oidc', 'Intake fixture', false), (${otherId}, 'oidc', 'Second intake fixture', false)`;
	try {
		const request = { form: { name: "Join", sections: [{ title: "Team", inputs: { team: { type: "attributeSelect", attributeSelect: { attributeName: "team", values: [] } } } }], settings: { awaitingApprovalMessage: "Wait" } }, supplementalForms: [] };
		const first = await call("PUT", `/control-panel/api/user-intake/v2/providers/${providerRid}`, request);
		expect(first.status).toBe(200);
		const nonAdmin = { ...fallbackUser, id: crypto.randomUUID(), isAdmin: false };
		expect((await userContext.run(nonAdmin, () => call("PUT", `/control-panel/api/user-intake/v2/providers/${providerRid}`, request))).status).toBe(403);
		expect(first.body.version).toBe(1);
		expect(first.body.form.formSettings.awaitingApprovalMessage).toBe("Wait");
		expect(first.body.form.form.id.length).toBeGreaterThan(0);
		const second = await call("PUT", `/control-panel/api/user-intake/v2/providers/${providerRid}`, { ...request, form: { name: "Join again", sections: [{ inputs: { location: { type: "attributeText", attributeText: { attributeName: "location" } } } }] } });
		expect(second.body.version).toBe(2);
		expect(second.body.form.form.id).toBe(first.body.form.form.id);
		expect((await call("GET", `/control-panel/api/user-intake/v2/providers/${providerRid}?version=1`)).body.form.form.name).toBe("Join");
		expect((await call("GET", `/control-panel/api/user-intake/v2/providers/${providerRid}`)).body.form.form.name).toBe("Join again");
		expect((await call("GET", `/control-panel/api/user-intake/v2/providers/${id}`)).body.version).toBe(2);
		const settings = { publishedConfigurationVersion: 1, minimumRequiredConfigurationVersion: 1, approvalsDisplaySettings: { prominentAttributeNames: ["team"] } };
		expect((await call("PUT", `/control-panel/api/user-intake/v2/providers/${providerRid}/settings`, settings)).status).toBe(204);
		const denied = await userContext.run(nonAdmin, () =>
			call("PUT", `/control-panel/api/user-intake/v2/providers/${providerRid}/settings`, {
				publishedConfigurationVersion: 2,
				minimumRequiredConfigurationVersion: 1,
			}),
		);
		expect(denied.status).toBe(403);
		expect(await call("GET", `/control-panel/api/user-intake/v2/providers/${providerRid}/settings`)).toEqual({ status: 200, body: settings });
		expect((await call("GET", `/control-panel/api/user-intake/v2/${enrollmentRid}/attributes`)).body).toContain("team");
		expect((await call("GET", `/control-panel/api/user-intake/v2/${enrollmentRid}/attributes`)).body).not.toContain("location");
		const otherRequest = { form: { name: "Other", sections: [{ inputs: [{ attributeName: "region" }] }] } };
		expect((await call("PUT", `/control-panel/api/user-intake/v2/providers/${otherRid}`, otherRequest)).body.version).toBe(1);
		expect((await call("GET", `/control-panel/api/user-intake/v2/providers/${otherRid}/settings`)).body).toEqual({});
		expect((await call("GET", `/control-panel/api/user-intake/v2/${enrollmentRid}/attributes`)).body).not.toContain("region");
		expect((await call("PUT", `/control-panel/api/user-intake/v2/providers/${otherRid}/settings`, { publishedConfigurationVersion: 1 })).status).toBe(204);
		expect((await call("GET", `/control-panel/api/user-intake/v2/${enrollmentRid}/attributes`)).body).toEqual(expect.arrayContaining(["region", "team"]));
		expect((await call("GET", `/control-panel/api/user-intake/v2/providers/${otherRid}?version=2`)).status).toBe(404);
		expect((await call("GET", `/control-panel/api/user-intake/v2/providers/${providerRid}`)).body.form.form.name).toBe("Join again");
		await pg`delete from auth_providers where id = ${otherId}`;
		expect((await call("GET", `/control-panel/api/user-intake/v2/${enrollmentRid}/attributes`)).body).not.toContain("region");
		expect((await call("PUT", `/control-panel/api/user-intake/v2/providers/${providerRid}/settings`, { publishedConfigurationVersion: 20 })).status).toBe(400);
		expect((await call("GET", `/control-panel/api/user-intake/v2/providers/${providerRid}/settings`)).body).toEqual(settings);
		expect((await call("PUT", `/control-panel/api/user-intake/v2/providers/${providerRid}/settings`, { publishedConfigurationVersion: 2, minimumRequiredConfigurationVersion: 1 })).status).toBe(204);
		expect((await call("GET", `/control-panel/api/user-intake/v2/${enrollmentRid}/attributes`)).body).toContain("location");
		expect((await call("GET", `/control-panel/api/user-intake/v2/${enrollmentRid}/attributes`)).body).not.toContain("team");
		expect((await call("GET", "/control-panel/api/user-intake/v2/unknown/attributes")).status).toBe(404);
		const concurrent = await Promise.all(
			["Concurrent A", "Concurrent B"].map((name) =>
				call("PUT", `/control-panel/api/user-intake/v2/providers/${providerRid}`, {
					form: { name, sections: [] },
				}),
			),
		);
		expect(concurrent.map((response) => response.status)).toEqual([200, 200]);
		expect(concurrent.map((response) => response.body.version).sort()).toEqual([3, 4]);
		for (const response of concurrent) {
			expect(response.body.form.form.id).toBe(first.body.form.form.id);
			expect((await call("GET", `/control-panel/api/user-intake/v2/providers/${providerRid}?version=${response.body.version}`)).body).toEqual(response.body);
		}
		expect((await call("GET", `/control-panel/api/user-intake/v2/providers/${providerRid}/settings`)).body.publishedConfigurationVersion).toBe(2);
		expect((await call("GET", `/control-panel/api/user-intake/v2/${enrollmentRid}/attributes`)).body).toContain("location");
		expect((await call("PUT", `/control-panel/api/user-intake/v2/providers/${providerRid}`, { form: { name: "Invalid", sections: null } })).status).toBe(400);
		const base = `/control-panel/api/user-intake/v2/providers/${providerRid}`;
		const extra = { name: "Extra", sections: [] };
		const collision = { ...extra, formId: first.body.form.form.id };
		expect((await call("PUT", base, { ...request, supplementalForms: [collision] })).status).toBe(400);
		expect((await call("GET", base)).body.version).toBe(4);
		const added = await call("PUT", base, { ...request, supplementalForms: [extra] });
		expect(added.status).toBe(200);
		const extraId = added.body.supplementalForms[0].form.id;
		expect(extraId).not.toBe(first.body.form.form.id);
		const renamed = await call("PUT", base, { ...request, supplementalForms: [{ ...extra, formId: extraId, name: "Renamed extra" }] });
		expect(renamed.body.supplementalForms[0].form).toMatchObject({ id: extraId, name: "Renamed extra" });
		expect((await call("GET", `${base}?version=${added.body.version}`)).body.supplementalForms[0].form).toMatchObject({ id: extraId, name: "Extra" });
		const provider = await getProvider(id);
		if (!provider) throw new Error("Missing provider fixture");
		await saveAdministration(id, { ...await administration(provider), enrollment_rid: secondEnrollment });
		expect((await call("GET", `/control-panel/api/user-intake/v2/${enrollmentRid}/attributes`)).body).not.toContain("location");
		expect((await call("GET", `/control-panel/api/user-intake/v2/${secondEnrollment}/attributes`)).body).toEqual(["location"]);
		await pg`delete from auth_providers where id = ${id}`;
		expect((await call("GET", `/control-panel/api/user-intake/v2/${secondEnrollment}/attributes`)).body).toEqual([]);
	} finally {
		await pg`delete from kv where namespace = 'user-intake-configuration-v2' and key in (${providerRid}, ${otherRid})`;
		await pg`delete from auth_providers where id in (${id}, ${otherId})`;
		await editEnrollments(async ({ enrollments }) => delete enrollments[secondEnrollment]);
	}
});
