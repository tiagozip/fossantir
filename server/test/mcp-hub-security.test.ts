import { afterAll, beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";
import {
	ensureMcpCompassResources,
	mcpRegistrations,
	mcpThirdPartyApps,
} from "../services/mcp-hub";

const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
const suffix = crypto.randomUUID().slice(0, 8);
const appRid = "ri.third-party-applications.main.application.demo-app";
const registrationRid = "ri.mcp.main.ontology-mcp.demo-app-mcp";
const projectRid = "ri.compass.main.folder.proj-demo";
const bogusAppRid = `ri.third-party-applications.main.application.nope-${suffix}`;
const bogusRegistrationRid = `ri.mcp.main.ontology-mcp.nope-${suffix}`;

const hashes: Record<string, string> = {
	UpdateMcpSettings:
		"d1dfabca3c9dc432d439741da671141352cee188be25d4fde900e7412146b445",
	UpdateOntologyMcpApplicationScopes:
		"c5849e6036ef296d010e79421a9176aa90b48377abd4143ed86fef1071647fa7",
	McpDetailPageQuery:
		"1d2d1c71a8bf6bbcb32556d36a2bb9ea426f31ab38da8af326abd132dbb7a4cc",
};

let outsider: CurrentUser;
let admin: CurrentUser;

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	await loadServices();
	const outsiderUser = await createUser({ username: `mcphub-out-${suffix}` });
	const adminUser = await createUser({
		username: `mcphub-admin-${suffix}`,
		isAdmin: true,
	});
	outsider = {
		id: outsiderUser.id,
		username: outsiderUser.username,
		displayName: outsiderUser.username,
		email: "",
		isAdmin: false,
	};
	admin = {
		id: adminUser.id,
		username: adminUser.username,
		displayName: adminUser.username,
		email: "",
		isAdmin: true,
	};
	const org = createOrganization(`mcphub-org-${suffix}`);
	setOrganizationMembers(org.rid, [outsiderUser.id]);
	await userContext.run(admin, async () => ensureMcpCompassResources());
	state.roleGrants[projectRid] = [
		{ role: "compass:manage", principal: { type: "USER", id: adminUser.id } },
	];
});

afterAll(() => {
	delete state.roleGrants[projectRid];
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

const gql = async (
	user: CurrentUser,
	name: string,
	variables: Record<string, unknown>,
) => {
	const url = new URL("http://localhost/graphql-gateway/api/bulk");
	const payload = { requests: [{ name, hash: hashes[name], variables }] };
	const req = new Request(url, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(payload),
	});
	const response = await userContext.run(user, () =>
		dispatch(req, url, url.pathname),
	);
	return response ? await response.text() : "";
};

test("an unknown application rid does not fall back to another application", async () => {
	const before = mcpThirdPartyApps.get(appRid)?.mcpDescription;
	const beforeOps = [...(mcpThirdPartyApps.get(appRid)?.operationsV2 ?? [])];
	const settings = await gql(outsider, "UpdateMcpSettings", {
		applicationRid: bogusAppRid,
		mcpSettings: { description: `planted ${suffix}` },
		branch: {},
	});
	expect(settings).not.toContain(`planted ${suffix}`);
	expect(mcpThirdPartyApps.get(appRid)?.mcpDescription).toBe(before);

	const scopes = await gql(outsider, "UpdateOntologyMcpApplicationScopes", {
		applicationRid: bogusAppRid,
		clientAllowedOperations: [`PLANTED_${suffix}`],
		branch: {},
	});
	expect(scopes).not.toContain(`PLANTED_${suffix}`);
	expect(mcpThirdPartyApps.get(appRid)?.operationsV2).toEqual(beforeOps);

	const detail = await gql(outsider, "McpDetailPageQuery", {
		rid: bogusRegistrationRid,
		branch: {},
		mcpRuntimeBranch: {},
	});
	expect(detail).not.toContain(
		mcpThirdPartyApps.get(appRid)?.clientId as string,
	);
});

test("a user outside the application's organization cannot read or change it", async () => {
	const before = mcpThirdPartyApps.get(appRid)?.mcpDescription;
	const beforeDescription = mcpRegistrations.get(registrationRid)?.description;

	const read = await gql(outsider, "McpDetailPageQuery", {
		rid: registrationRid,
		branch: {},
		mcpRuntimeBranch: {},
	});
	expect(read).not.toContain(
		mcpThirdPartyApps.get(appRid)?.clientId as string,
	);

	const settings = await gql(outsider, "UpdateMcpSettings", {
		applicationRid: appRid,
		mcpSettings: { description: `outsider ${suffix}` },
		branch: {},
	});
	expect(settings).not.toContain(`outsider ${suffix}`);
	expect(mcpThirdPartyApps.get(appRid)?.mcpDescription).toBe(before);

	const scopes = await gql(outsider, "UpdateOntologyMcpApplicationScopes", {
		applicationRid: appRid,
		clientAllowedOperations: [`OUTSIDER_${suffix}`],
		branch: {},
	});
	expect(scopes).not.toContain(`OUTSIDER_${suffix}`);
	expect(mcpRegistrations.get(registrationRid)?.description).toBe(
		beforeDescription,
	);
});

test("an administrator still edits the real application", async () => {
	const description = `admin note ${suffix}`;
	const settings = await gql(admin, "UpdateMcpSettings", {
		applicationRid: appRid,
		mcpSettings: { description },
		branch: {},
	});
	expect(settings).toContain(description);
	expect(mcpThirdPartyApps.get(appRid)?.mcpDescription).toBe(description);
	const scopes = await gql(admin, "UpdateOntologyMcpApplicationScopes", {
		applicationRid: appRid,
		clientAllowedOperations: ["ONTOLOGIES_READ"],
		branch: {},
	});
	expect(scopes).toContain("ONTOLOGIES_READ");
	expect(mcpThirdPartyApps.get(appRid)?.operationsV2).toEqual([
		"ONTOLOGIES_READ",
	]);
});
