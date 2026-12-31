import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { createOrganization, deleteOrganization, setOrganizationMembers } from "../lib/access";
import { fallbackUser, userContext } from "../lib/current-user";
import { org } from "../lib/store";
import { dispatch, loadServices } from "../router";

beforeAll(async () => {
	await loadServices();
});

const organizationRid = org.rid;
const call = async (path: string, method = "GET", input?: unknown, status = 200) => {
	const url = new URL(`http://localhost/carbon-server/api${path}`);
	const response = await dispatch(
		new Request(url, {
			method,
			headers: { "content-type": "application/json" },
			body: input === undefined ? undefined : JSON.stringify(input),
		}),
		url,
		url.pathname,
	);
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	expect(response.status).toBe(status);
	return response.json();
};

test("workshop organization settings persist and drive policy checks", async () => {
	const moduleRid = "ri.workshop.main.module.allowed";
	const kioskSettings = `/workshop-control-panel/kiosk-mode/${organizationRid}/settings`;
	const kioskUpdate = `/workshop-control-panel/kiosk-mode/${organizationRid}/update-settings`;
	const kioskHistory = `/workshop-control-panel/kiosk-mode/${organizationRid}/session-history`;
	await call(kioskUpdate, "POST", { enabled: false, allowList: [] });
	expect((await call(kioskSettings)).enabled).toBe(false);
	await call(kioskUpdate, "POST", { enabled: true, allowList: [moduleRid] });
	expect(await call(`/workshop-control-panel/kiosk-mode/${organizationRid}/allowList/${moduleRid}`)).toEqual({ isOnAllowList: true });
	expect(await call(`/workshop-control-panel/kiosk-mode/${organizationRid}/allowList/ri.workshop.main.module.denied`)).toEqual({ isOnAllowList: false });
	expect((await call(kioskSettings)).enabled).toBe(true);
	const { module } = await call("/modules/v2", "POST", { defaultName: "Kiosk module", parentFolderRid: "ri.compass.main.folder.proj-demo" });
	const grant = await call(`/modules/${module.rid}/session-grant/${module.metadata.version}`, "POST", { sessionName: "Lobby" });
	const history = await call(kioskHistory, "POST", { moduleRid: module.rid });
	expect(history.values).toEqual([expect.objectContaining({ kioskModeSessionId: grant.kioskModeSessionId, sessionName: "Lobby", active: true })]);
	expect((await call(kioskHistory, "POST", { moduleRid })).values).toEqual([]);
	await call(`/modules/revoke-session/${grant.kioskModeSessionId}`, "POST", {});
	expect((await call(kioskHistory, "POST", { moduleRid: module.rid })).values).toEqual([
		expect.objectContaining({ kioskModeSessionId: grant.kioskModeSessionId, active: false }),
	]);
	expect((await call(`/workshop-control-panel/kiosk-mode/other-organization/session-history`, "POST", {})).values).toEqual([]);

	const externalSettings = `/workshop-control-panel/external-uri/${organizationRid}/settings`;
	const externalUpdate = `/workshop-control-panel/external-uri/${organizationRid}/update-settings`;
	const externalValidate = `/workshop-control-panel/external-uri/${organizationRid}/validate-settings`;
	const settings = { enabled: true, allowedUriPrefixes: ["https://example.com/app"] };
	await call(externalUpdate, "POST", settings);
	expect(await call(externalSettings)).toMatchObject(settings);
	expect(await call(externalValidate, "POST", settings)).toEqual({ valid: true, invalidUris: [] });
	const proposed = { enabled: false, allowedUriPrefixes: ["https://new.example/app"] };
	expect(await call(externalValidate, "POST", proposed)).toEqual({ valid: true, invalidUris: [] });
	expect(await call(externalValidate, "POST", { allowedUriPrefixes: [...proposed.allowedUriPrefixes, "not a uri"] })).toEqual({ valid: false, invalidUris: ["not a uri"] });
	expect(await call(externalSettings)).toMatchObject(settings);
	await call(externalUpdate, "POST", { allowedUriPrefixes: ["not a uri"] }, 400);
	expect(await call(externalSettings)).toMatchObject(settings);
	expect(await kvGet("workshop-control-panel", `external-uri/${organizationRid}`)).toMatchObject(settings);
	expect(await kvGet("workshop-control-panel", `kiosk-mode/${organizationRid}`)).toMatchObject({ enabled: true, allowList: [moduleRid] });
	const otherOrganization = `other-${crypto.randomUUID()}`;
	await call(`/workshop-control-panel/external-uri/${otherOrganization}/update-settings`, "POST", { enabled: false, allowedUriPrefixes: ["https://other.example"] });
	expect(await call(`/workshop-control-panel/external-uri/${otherOrganization}/settings`)).toMatchObject({ enabled: false, allowedUriPrefixes: ["https://other.example"] });
	expect(await call(externalSettings)).toMatchObject(settings);
	await call(kioskUpdate, "POST", { enabled: false, allowList: [] });
	expect(await call(`/workshop-control-panel/kiosk-mode/${organizationRid}/allowList/${moduleRid}`)).toEqual({ isOnAllowList: false });
});

test("an organization administrator cannot change another organization's settings", async () => {
	const mine = createOrganization(`Workshop ${crypto.randomUUID()}`);
	const other = createOrganization(`Workshop ${crypto.randomUUID()}`);
	const administrator = { ...fallbackUser, id: `workshop-${crypto.randomUUID()}`, isAdmin: false, roles: ["organization-administrator"] };
	setOrganizationMembers(mine.rid, [administrator.id]);
	try {
		await userContext.run(administrator, async () => {
			const settings = { enabled: true, allowedUriPrefixes: ["https://example.com"] };
			await call(`/workshop-control-panel/external-uri/${mine.rid}/update-settings`, "POST", settings);
			expect(await call(`/workshop-control-panel/external-uri/${mine.rid}/settings`)).toMatchObject(settings);
			await call(`/workshop-control-panel/external-uri/${other.rid}/update-settings`, "POST", settings, 403);
			await call(`/workshop-control-panel/kiosk-mode/${other.rid}/update-settings`, "POST", { enabled: true, allowList: [] }, 403);
		});
		expect(await call(`/workshop-control-panel/external-uri/${other.rid}/settings`)).toEqual({ enabled: false, allowedUriPrefixes: [] });
	} finally {
		deleteOrganization(mine.rid);
		deleteOrganization(other.rid);
	}
});
