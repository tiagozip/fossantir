import { afterEach, beforeEach, expect, setSystemTime, test } from "bun:test";
import { kvGet } from "../db";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { fallbackUser, userContext } from "../lib/current-user";
import { org } from "../lib/store";
import type { Service } from "../router";
import controlPanel, {
	markingAccessUpdate,
	organizationGuests,
	organizationMarking,
	organizationMetadata,
	resetOrganizationAdministrators,
} from "../services/control-panel";
import markings from "../services/markings";
import { gfis } from "../services/gfis";
import languageModels from "../services/language-model-service";
import usage from "../services/usage-aggregator";
import settings from "../services/workspace-settings";

const request = async (
	service: Service,
	path: string,
	body?: unknown,
	method: "GET" | "POST" = "POST",
) => {
	const url = new URL(path, "http://localhost:5321");
	const response = await service.handle({
		url,
		path,
		method,
		req: new Request(url, { method }),
		body: async () => body ?? {},
	});
	expect(response?.status).toBe(200);
	return response?.json();
};

beforeEach(() => setSystemTime(new Date("2026-11-13T12:00:00.000Z")));
afterEach(() => setSystemTime());

const base = "/usage-aggregator/api/usage/table/model/test";
const range = {
	timeBucketRange: {
		bucketPeriod: "DAILY",
		range: {
			startInclusive: "2026-11-01T00:00:00.000Z",
			endInclusive: "2026-11-13T12:00:00.000Z",
		},
	},
	aggregation: ["KEEP_INVOICED_DIMENSION", "KEEP_TIMESERIES"],
	filter: { invoicedDimension: ["FOUNDRY_COMPUTE"] },
};

test("granular usage preserves totals and isolates selected resources", async () => {
	const ranked = await request(usage, `${base}/top-resources`, {
		toResourceInclusive: 100_000,
	});
	const attributions = Object.values(ranked.granularAttributions);
	expect(attributions.length).toBeGreaterThan(1);
	const granular = await request(usage, `${base}/usage/granular`, {
		...range,
		granularResources: attributions,
	});
	const summary = await request(usage, `${base}/usage/summary`, range);
	expect(granular.rows.length).toBe(attributions.length);
	expect(
		granular.rows.reduce(
			(sum: number, row: { usage: { total: number } }) => sum + row.usage.total,
			0,
		),
	).toBe(summary.rows[0].usage.total);
	const selected = await request(usage, `${base}/usage/granular`, {
		...range,
		granularResources: [attributions[0]],
	});
	expect(selected.rows).toHaveLength(1);
	expect(selected.rows[0].granularAttribution).toEqual(attributions[0]);
	const empty = await request(usage, `${base}/usage/granular`, {
		...range,
		granularResources: [],
	});
	expect(empty.rows).toEqual([]);
});

test("resource rankings honor dimension and rank bounds", async () => {
	const empty = await request(usage, `${base}/top-resources`, {
		filter: { invoicedDimension: "FOUNDRY_ONTOLOGY" },
	});
	expect(empty.granularAttributions).toEqual({});
	const ranked = await request(usage, `${base}/top-resources`, {
		fromResourceInclusive: 2,
		toResourceInclusive: 2,
	});
	expect(Object.keys(ranked.granularAttributions)).toEqual(["2"]);
});

test("top sources are usage categories the client can name", async () => {
	const summary = await request(usage, `${base}/usage/summary`, {
		...range,
		aggregation: ["KEEP_CATEGORY"],
		filter: {},
	});
	expect(summary.rows.length).toBeGreaterThan(0);
	const categories = summary.rows.map(
		(row: { categoryV2: { id: string } }) => row.categoryV2.id,
	);
	expect(categories).toContain("TRANSFORMS");
	expect(summary.rows[0].categoryV2.defaultDisplayName).toBe("Transforms");
});

test("pace and pgl app configs resolve to enrollment scope", async () => {
	const call = async (path: string, method: string, body: unknown = {}) => {
		const url = new URL(path, "http://localhost:5305");
		return gfis.handle({
			url,
			path,
			method,
			req: new Request(url, { method }),
			body: async () => body,
		});
	};
	for (const config of [
		"appconfig-mt-pace-config",
		"appconfig-mt-pgl-config",
	]) {
		const scope = await call(
			`/gfis/api/application/configs/custom/${config}/type/schema/scope`,
			"GET",
		);
		expect(await scope?.json()).toBe("ENROLLMENT");
		const document = await call(
			`/gfis/api/application/configs/custom/${config}/document/load`,
			"PUT",
			{ documentId: `ri.appconfig..${config}`, scope: { type: "enrollment" } },
		);
		const payload = await document?.json();
		expect(payload?.metadata?.permissions).toContain("READ");
	}
	const unknown = await call(
		"/gfis/api/application/configs/custom/unknown-config/type/schema/scope",
		"GET",
	);
	expect(unknown).toBeUndefined();
});

test("setting visibility responses match the client contracts", async () => {
	const config = await request(
		languageModels,
		"/language-model-service/api/model-management/enrollment/test/config",
		undefined,
		"GET",
	);
	expect(config.enrollmentConfig.aipEnablementStatus).toBe("ENABLED");
	expect(config.enrollmentConfig.enrollmentRid).toBe("test");
	const applications = await request(
		settings,
		"/workspace/api/settings/organizations/test/application-settings",
		undefined,
		"GET",
	);
	expect(applications.applicationSettings).toEqual([]);
});

const orgRequest = async (
	service: Service,
	path: string,
	method: string,
	body: unknown = {},
) => {
	const url = new URL(path, "http://localhost:5321");
	const response = await service.handle({
		url,
		path,
		method,
		req: new Request(url, { method }),
		body: async () => body,
	});
	return response;
};

const orgJson = async (...args: Parameters<typeof orgRequest>) => {
	const response = await orgRequest(...args);
	if (!response) throw new Error(`unhandled ${args[2]} ${args[1]}`);
	return response.json();
};

test("organization marking permissions round trip", async () => {
	resetOrganizationAdministrators();
	const user = await createUser({ username: "marking-user" });
	const markingPath = `/multipass/api/authz/markings/markings/${org.rid.split(".").pop()}`;
	const before = await (await orgRequest(organizationMarking, markingPath, "GET"))?.json();
	expect(before.marking.organizationRid).toBe(org.rid);
	expect(JSON.stringify(before.markingPermissionInfo.permissions.USE)).not.toContain(user.id);
	const updated = await (
		await orgRequest(organizationMarking, markingPath, "PUT", {
			permissionsToAdd: {
				USE: [{ principalId: user.id, principalType: "USER" }],
			},
		})
	)?.json();
	expect(updated.markingPermissionInfo.permissions.USE).toContainEqual({
		principalId: user.id,
		principalType: "USER",
	});
	const permissions = await (
		await orgRequest(organizationMetadata, "/multipass/api/organizations/v2/permissions", "POST", [org.rid])
	)?.json();
	expect(JSON.stringify(permissions)).toContain(user.id);
	await orgRequest(organizationMarking, markingPath, "PUT", {
		permissionsToRemove: {
			USE: [{ principalId: user.id, principalType: "USER" }],
		},
	});
	const after = await (await orgRequest(organizationMarking, markingPath, "GET"))?.json();
	expect(JSON.stringify(after.markingPermissionInfo.permissions.USE)).not.toContain(user.id);
	resetOrganizationAdministrators();
});

test("guest access and administrators persist and require an admin", async () => {
	resetOrganizationAdministrators();
	const guest = await createUser({ username: "marking-guest" });
	const marking = org.rid.split(".").pop();
	await orgRequest(markingAccessUpdate, "/multipass/api/authz/markings/access/update", "POST", [
		{ markingId: marking, principalIdsToGrant: [guest.id], principalIdsToRevoke: [] },
	]);
	const guests = await (
		await orgRequest(organizationGuests, "/multipass/api/authz/markings/access/organizations", "POST", {
			organizationRids: [org.rid],
		})
	)?.json();
	expect(JSON.stringify(guests)).toContain(guest.id);
	const denied = await userContext.run(
		{ ...fallbackUser, isAdmin: false },
		() =>
			orgRequest(
				organizationMetadata,
				`/multipass/api/organizations/${org.rid}/administrators`,
				"POST",
				{ principalIdMap: { [guest.id]: ["USE"] } },
			),
	);
	expect(denied?.status).toBe(403);
	const saved = await orgRequest(
		organizationMetadata,
		`/multipass/api/organizations/${org.rid}/administrators`,
		"POST",
		{ principalIdMap: { [guest.id]: ["USE"] } },
	);
	expect(saved?.status).toBe(204);
	resetOrganizationAdministrators();
});

test("each organization keeps its own guests and only its people read or change them", async () => {
	resetOrganizationAdministrators();
	const suffix = crypto.randomUUID().slice(0, 8);
	const access = "/multipass/api/authz/markings/access";
	const as = async (name: string, roles: string[] = []) => {
		const { id, username } = await createUser({ username: `${name}-${suffix}`, isAdmin: false });
		return { id, username, displayName: username, email: "", isAdmin: false, roles };
	};
	const [administrator, member, outsider, guest] = [await as("admin", ["organization-administrator"]), await as("member"), await as("outsider"), await as("guest")];
	const other = createOrganization(`guests-${suffix}`).rid;
	setOrganizationMembers(other, [administrator.id, member.id]);
	setOrganizationMembers(createOrganization(`elsewhere-${suffix}`).rid, [outsider.id]);
	const update = (user: typeof member, changes: unknown[]) =>
		userContext.run(user, () => orgRequest(markingAccessUpdate, `${access}/update`, "POST", changes));
	const guestsOf = async (user: typeof member) =>
		(await userContext.run(user, () => orgJson(organizationGuests, `${access}/organizations`, "POST", { organizationRids: [other, org.rid] }))).guests;
	const grant = { markingId: other.split(".").pop(), principalIdsToGrant: [guest.id], principalIdsToRevoke: [] };

	expect((await update(outsider, [grant]))?.status).toBe(403);
	expect((await update(member, [grant]))?.status).toBe(403);
	expect((await guestsOf(member))[other]).toEqual([]);
	expect((await update(administrator, [grant]))?.status).toBe(204);
	expect(await guestsOf(member)).toEqual({ [other]: [{ principalId: guest.id, principalType: "USER" }], [org.rid]: [] });
	expect(await guestsOf(outsider)).toEqual({ [org.rid]: [] });
	const stored = await kvGet<{ entries: [string, string[]][] }>("control-panel", "organization-guests");
	expect(stored?.entries).toContainEqual([other, [guest.id]]);

	const revoke = { ...grant, principalIdsToGrant: [], principalIdsToRevoke: [guest.id] };
	expect((await update(administrator, [revoke, { markingId: "missing" }]))?.status).toBe(403);
	expect((await guestsOf(member))[other]).toHaveLength(1);
	expect((await update(administrator, [revoke]))?.status).toBe(204);
	expect((await guestsOf(member))[other]).toEqual([]);
});

test("a batch that names an organization marking still changes the other markings", async () => {
	const base = "/multipass/api/authz/markings";
	const suffix = crypto.randomUUID().slice(0, 8);
	const { id: principalId } = await createUser({ username: `batch-${suffix}` });
	const { category } = await orgJson(markings, `${base}/categories/v2`, "POST", { displayName: `Batch ${suffix}` });
	const { marking } = await orgJson(markings, `${base}/categories/${category.id}/markings/v2`, "POST", { displayName: `Secret ${suffix}` });
	const grant = (markingId: string) => ({ markingId, principalIdsToGrant: [principalId], principalIdsToRevoke: [] });
	const update = (ids: string[]) => orgRequest(markingAccessUpdate, `${base}/access/update`, "POST", ids.map(grant));
	const organization = org.rid.split(".").pop() as string;
	const holders = async () =>
		(await orgJson(markings, `${base}/access`, "POST", { markingIds: [marking.id] })).principalIdsByMarkingId[marking.id];

	resetOrganizationAdministrators();
	expect((await update([organization, "missing"]))?.status).toBe(404);
	expect(JSON.stringify(await orgJson(organizationGuests, `${base}/access/organizations`, "POST", { organizationRids: [org.rid] }))).not.toContain(principalId);
	expect((await update([organization, marking.id]))?.status).toBe(204);
	expect(await holders()).toContainEqual({ principalId, principalType: "USER" });
	resetOrganizationAdministrators();
});

test("application-specific admin roles list members and persist edits", async () => {
	const base = "/control-panel/api/org-admin/admin-role";
	const call = async (path: string, method: string, data?: unknown) => {
		const url = new URL(`http://localhost:5321${path}`);
		const response = await controlPanel.handle({
			url,
			path: url.pathname,
			method,
			req: new Request(url, { method }),
			body: async () => data,
		});
		if (!response) throw new Error(`No response for ${path}`);
		return response;
	};
	const listed = (await (await call(base, "GET")).json()) as {
		adminRoles: { adminRoleId: string; displayName: string; adminPermissions: { operation: string; displayName: string }[]; adminOperations: { operation: string }[] }[];
	};
	const ids = listed.adminRoles.map((r) => r.adminRoleId);
	expect(ids).toContain("control-panel-it-admin");
	for (const r of listed.adminRoles) {
		expect(r.adminPermissions.length).toBeGreaterThan(0);
		expect(r.adminOperations.map((o) => o.operation)).toEqual(r.adminPermissions.map((p) => p.operation));
	}
	const person = await createUser({ username: "it-admin-member" });
	const member = { type: "userId", userId: { id: person.id } };
	const save = await call(`${base}/magritte-admin/members-v2`, "PUT", { adminMembers: [member], orgRid: org.rid });
	expect(save.status).toBe(204);
	expect(await (await call(`${base}/magritte-admin/members-v2`, "GET")).json()).toEqual([member]);
	const bulk = (await (await call(`${base}/members`, "PUT", { orgRid: org.rid, adminRoleIds: ["magritte-admin", "unknown"] })).json()) as {
		principalsByAdminRoleId: Record<string, unknown[]>;
	};
	expect(bulk.principalsByAdminRoleId).toEqual({ "magritte-admin": [member] });
	const denied = await userContext.run({ ...fallbackUser, isAdmin: false }, () =>
		call(`${base}/magritte-admin/members-v2`, "PUT", { adminMembers: [], orgRid: org.rid }),
	);
	expect(denied.status).toBe(403);
});

test("organization description updates persist into metadata", async () => {
	const path = `/multipass/api/organizations/${org.rid}`;
	expect((await orgRequest(organizationMetadata, path, "PUT", { description: "our org" }))?.status).toBe(204);
	const all = await (await orgRequest(organizationMetadata, "/multipass/api/organizations/v2/all", "PUT"))?.json();
	expect(all[org.rid].description).toBe("our org");
	const denied = await userContext.run({ ...fallbackUser, isAdmin: false }, () =>
		orgRequest(organizationMetadata, path, "PUT", { description: "nope" }),
	);
	expect(denied?.status).toBe(403);
});
