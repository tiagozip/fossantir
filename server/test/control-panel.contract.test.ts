import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { fallbackUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

const prefix = "/control-panel/api";
const enrollment = "ri.control-panel.main.enrollment.fossantir";
const organization = "ri.multipass..organization.0000";

beforeAll(async () => {
	await loadServices();
});

const call = async (method: string, path: string, value?: unknown) => {
	const url = new URL(`http://localhost${prefix}${path}`);
	const response = await dispatch(
		new Request(url, {
			method,
			headers: { "content-type": "application/json" },
			body: value === undefined ? undefined : JSON.stringify(value),
		}),
		url,
		url.pathname,
	);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

test("GET domain lists domains as an array", async () => {
	const res = await call("GET", "/domain");
	expect(Array.isArray(await res.json())).toBe(true);
});

test("GET domain/all-domain-names and palantir-root-domain-names answer string arrays", async () => {
	for (const path of [
		"/domain/all-domain-names",
		"/domain/palantir-root-domain-names",
		"/domain/environment-base-domain-names",
	]) {
		const names = (await (await call("GET", path)).json()) as unknown[];
		expect(Array.isArray(names)).toBe(true);
		for (const name of names) expect(typeof name).toBe("string");
	}
});

test("GET domain/migration-status reports a status and a type", async () => {
	const body = (await (await call("GET", "/domain/migration-status")).json()) as {
		status: string;
		type: string;
	};
	expect(typeof body.status).toBe("string");
	expect(typeof body.type).toBe("string");
});

test("GET environment/available-platforms lists the platforms", async () => {
	const body = (await (await call("GET", "/environment/available-platforms")).json()) as {
		platforms: string[];
	};
	expect(Array.isArray(body.platforms)).toBe(true);
	expect(body.platforms).toContain("FOUNDRY");
});

test("GET environment/applied-apollo-labels wraps labels in an object", async () => {
	const body = (await (await call("GET", "/environment/applied-apollo-labels")).json()) as {
		labels: Record<string, unknown>;
	};
	expect(typeof body.labels).toBe("object");
});

test("GET mfa/is-available answers the object the authentication screen reads", async () => {
	const body = (await (await call("GET", "/mfa/is-available")).json()) as { isAvailable: boolean };
	expect(typeof body.isAvailable).toBe("boolean");
});

test("GET filesystems/system returns the system filesystem", async () => {
	const body = (await (await call("GET", "/filesystems/system")).json()) as {
		rid: string;
		isSystem: boolean;
		markedForDeletion: boolean;
	};
	expect(body.rid).toBe("ri.compass.main.filesystem.system");
	expect(body.isSystem).toBe(true);
	expect(body.markedForDeletion).toBe(false);
});

test("GET filesystems/organizations/{rid}/marked-without-filesystem answers a bare boolean", async () => {
	const res = await call(
		"GET",
		"/filesystems/organizations/ri.multipass..organization.x/marked-without-filesystem",
	);
	expect(typeof (await res.json())).toBe("boolean");
});

test("GET admin/enrollment-rids lists enrollment rids as strings", async () => {
	const rids = (await (await call("GET", "/admin/enrollment-rids")).json()) as string[];
	expect(Array.isArray(rids)).toBe(true);
	for (const rid of rids) expect(rid).toMatch(/^ri\.control-panel\./);
});

test("GET enrollments/by-host returns an enrollment with its hosts and organizations", async () => {
	const body = (await (
		await call("GET", "/enrollments/by-host/contract.example.test")
	).json()) as { rid: string; hosts: string[]; organizations: string[] };
	expect(body.rid).toMatch(/^ri\.control-panel\./);
	expect(Array.isArray(body.hosts)).toBe(true);
	expect(Array.isArray(body.organizations)).toBe(true);
});

test("landing page batch lookups return only the known enrollment", async () => {
	const unknownRid = "ri.control-panel.main.enrollment.unknown";
	const { rids } = await (await call("GET", "/enrollments/rids")).json();
	expect(rids).toEqual([enrollment]);
	const requested = [...rids, unknownRid];
	const { enrollments } = await (
		await call("PUT", "/enrollments/by-rids", { rids: requested })
	).json();
	expect(Object.keys(enrollments)).toEqual([enrollment]);
	expect(enrollments[enrollment].rid).toBe(enrollment);
	const { organizationsByEnrollments } = await (
		await call("PUT", "/enrollments/by-rids/organizations", { enrollmentRids: requested })
	).json();
	expect(Object.keys(organizationsByEnrollments)).toEqual([enrollment]);
	expect(organizationsByEnrollments[enrollment]).toEqual([
		expect.objectContaining({ orgRid: organization }),
	]);
	const { platformsByEnrollment } = await (
		await call("PUT", "/enrollments/by-rids/platforms", { enrollmentRids: requested })
	).json();
	expect(platformsByEnrollment).toEqual({ [enrollment]: ["FOUNDRY"] });
});

test("native enrollment rename persists and updates the landing page data", async () => {
	const path = `/admin/enrollment/${enrollment}`;
	const { name: originalName } = await (await call("GET", path)).json();
	const name = "Flight Operations";
	try {
		const rename = await call("PUT", path, { customerName: name });
		expect(rename.status).toBe(200);
		expect(await rename.json()).toMatchObject({ rid: enrollment, name });
		expect(await kvGet("control-panel", `name:${enrollment}`)).toEqual({ name });
		const { enrollments } = await (
			await call("PUT", "/enrollments/by-rids", { rids: [enrollment] })
		).json();
		expect(enrollments[enrollment].name).toBe(name);
		expect((await call("PUT", path, { customerName: " " })).status).toBe(400);
		const missing = await call("PUT", `${path}-unknown`, { customerName: "Unknown" });
		expect(missing.status).toBe(404);
		const denied = await userContext.run({ ...fallbackUser, isAdmin: false, roles: [], directRoles: [] }, () =>
			call("PUT", path, { customerName: "Denied" }),
		);
		expect(denied.status).toBe(403);
		expect(await kvGet("control-panel", `name:${enrollment}`)).toEqual({ name });
	} finally {
		await call("PUT", path, { customerName: originalName });
	}
});

test("GET admin/enrollment creation-status reports the creation status of the enrollment", async () => {
	const body = (await (
		await call("GET", `/admin/enrollment/${enrollment}/creation-status`)
	).json()) as { status: string; creationStatus: string };
	expect(typeof body.status).toBe("string");
	expect(typeof body.creationStatus).toBe("string");
});

test("GET admin/enrollment creation-settings answers the name and hosts", async () => {
	const body = (await (
		await call("GET", `/admin/enrollment/${enrollment}/creation-settings`)
	).json()) as { name: string; hosts: string[] };
	expect(typeof body.name).toBe("string");
	expect(Array.isArray(body.hosts)).toBe(true);
});

test("GET admin/enrollment hosts/v2 answers the enrollment and organization hosts", async () => {
	const body = (await (
		await call("GET", `/admin/enrollment/${enrollment}/hosts/v2`)
	).json()) as {
		enrollmentHosts: string[];
		enrollmentDefaultHost: string;
		organizationHosts: Record<string, unknown>;
	};
	expect(Array.isArray(body.enrollmentHosts)).toBe(true);
	expect(typeof body.enrollmentDefaultHost).toBe("string");
	expect(typeof body.organizationHosts).toBe("object");
});

test("GET admin/enrollment customer-data-allowed and organization-creation-info answer flags", async () => {
	const allowed = await (
		await call("GET", `/admin/enrollment/${enrollment}/customer-data-allowed`)
	).json();
	expect(typeof allowed).toBe("boolean");
	const creation = (await (
		await call("GET", `/admin/enrollment/${enrollment}/organization-creation-info`)
	).json()) as { organizationCreationAllowed: boolean };
	expect(typeof creation.organizationCreationAllowed).toBe("boolean");
});

test("GET enrollments/{rid}/organizations lists the organizations of an enrollment", async () => {
	const body = (await (
		await call("GET", `/enrollments/${enrollment}/organizations`)
	).json()) as { organizations: string[] };
	expect(body.organizations).toContain(organization);
});

test("GET enrollments/by-organization and by-auth-header return an enrollment", async () => {
	const byOrg = (await (
		await call("GET", `/enrollments/by-organization/${organization}`)
	).json()) as { rid: string; organizations: string[] };
	expect(byOrg.rid).toMatch(/^ri\.control-panel\./);
	expect(byOrg.organizations).toContain(organization);
	const byHeader = (await (await call("GET", "/enrollments/by-auth-header")).json()) as {
		rid: string;
	};
	expect(byHeader.rid).toMatch(/^ri\.control-panel\./);
});

test("PUT enrollments by-rids/platforms and by-organizations answer maps keyed by request", async () => {
	const platforms = (await (
		await call("PUT", "/enrollments/by-rids/platforms", [enrollment])
	).json()) as { platformsByEnrollment: Record<string, string[]> };
	expect(Array.isArray(platforms.platformsByEnrollment[enrollment])).toBe(true);
	const byOrg = (await (
		await call("PUT", "/enrollments/by-organizations", [organization])
	).json()) as { enrollments: Record<string, { rid: string }> };
	expect(byOrg.enrollments[organization].rid).toMatch(/^ri\.control-panel\./);
});

test("GET filesystems/enrollments lists filesystems and the default one", async () => {
	const list = (await (await call("GET", `/filesystems/enrollments/${enrollment}`)).json()) as Array<{
		rid: string;
		enrollmentRid: string;
	}>;
	expect(Array.isArray(list)).toBe(true);
	for (const filesystem of list) expect(filesystem.enrollmentRid).toBe(enrollment);
	const defaultFs = (await (
		await call("GET", `/filesystems/enrollments/${enrollment}/default`)
	).json()) as { rid: string };
	expect(defaultFs.rid).toMatch(/^ri\.compass\.main\.filesystem\./);
});

test("GET organization-triaging provider rules answer null until rules are saved", async () => {
	for (const path of [
		"/organization-triaging/providers/ri.multipass..provider.x/groups",
		"/organization-triaging/providers/ri.multipass..provider.x/users",
	])
		expect(await (await call("GET", path)).json()).toBeNull();
});

test("GET authentication-provider enrollment creation-info answers the provider limit and count", async () => {
	const body = (await (
		await call("GET", `/authentication-provider/enrollment/${enrollment}/creation-info`)
	).json()) as { maxAuthenticationProviders: number; providerCount: number };
	expect(typeof body.maxAuthenticationProviders).toBe("number");
	expect(typeof body.providerCount).toBe("number");
});

test("GET environment metadata reads the stored enrollment", async () => {
	const { editEnrollments } = await import("../lib/enrollment-store");
	await editEnrollments(async (state) => {
		const current = state.enrollments[enrollment];
		current.creationSettings = { ...current.creationSettings, platformBootstrap: { foundry: {}, apollo: {} }, apolloLabels: { region: "local" } };
		current.restrictions = { ...current.restrictions, isItar: true };
		return true;
	});
	expect((await (await call("GET", "/environment/available-platforms")).json()).platforms.sort()).toEqual(["APOLLO", "FOUNDRY"]);
	expect((await (await call("GET", "/environment/applied-apollo-labels")).json()).labels).toEqual({ region: "local" });
	expect(await (await call("GET", "/environment/is-itar")).json()).toEqual({ isItar: true });
	await editEnrollments(async (state) => {
		const current = state.enrollments[enrollment];
		current.creationSettings = { ...current.creationSettings, platformBootstrap: { foundry: {} }, apolloLabels: {} };
		current.restrictions = { ...current.restrictions, isItar: false };
		return true;
	});
	expect(await (await call("GET", "/environment/is-itar")).json()).toEqual({ isItar: false });
});
