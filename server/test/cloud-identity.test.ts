import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { claim, createOrganization, setOrganizationMembers } from "../lib/access";
import { deleteCredential, putCredential, rawCredentialRow } from "../lib/credentials";
import { fallbackUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

await loadServices();

const call = async (method: string, path: string, input: unknown = {}) => {
	const url = new URL(`http://localhost/resource-policy-manager/api${path}`);
	const request = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: method === "GET" ? undefined : JSON.stringify(input),
	});
	const response = await dispatch(request, url, url.pathname);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

test("cloud identity lookup cannot bypass enrollment organization access", async () => {
	const organization = createOrganization(`cloud-enrollment-${crypto.randomUUID()}`);
	const owner = { ...fallbackUser, id: `cloud-owner-${crypto.randomUUID()}` };
	const outsider = { ...fallbackUser, id: `cloud-outsider-${crypto.randomUUID()}` };
	const otherOrganization = createOrganization(`cloud-other-${crypto.randomUUID()}`);
	setOrganizationMembers(organization.rid, [owner.id]);
	setOrganizationMembers(otherOrganization.rid, [outsider.id]);
	const enrollmentRid = `ri.resource-policy-manager.main.enrollment.${crypto.randomUUID()}`;
	claim(enrollmentRid, "enrollment", owner);
	const rid = await userContext.run(owner, async () => (
		await call("POST", "/cloud-identity/create", {
			enrollmentRid, cloudProvider: { type: "aws" },
			permissions: { viewerRoleGrants: ["owner"] }, credentials: { roleArn: "restricted-role" },
		})
	).json());
	await userContext.run(outsider, async () => {
		expect((await call("POST", "/cloud-identity/create", { enrollmentRid, cloudProvider: { type: "aws" } })).status).toBe(404);
		expect((await call("GET", `/cloud-identity/${rid}`)).status).toBe(404);
		expect(await (await call("POST", "/cloud-identity/get", [rid])).json()).toEqual({});
		expect(await (await call("POST", "/cloud-identity/credentials", [rid])).json()).toEqual({});
		expect((await call("POST", "/cloud-identity/update-permissions", { identityRid: rid, permissions: {} })).status).toBe(404);
	});
	await userContext.run(owner, async () => {
		expect((await (await call("GET", `/cloud-identity/${rid}`)).json()).permissions).toEqual({ viewerRoleGrants: ["owner"] });
		expect(await (await call("POST", "/cloud-identity/credentials", [rid])).json()).toEqual({ [rid]: { roleArn: "restricted-role" } });
	});
	await deleteCredential("cloud-identity", rid);
	setOrganizationMembers(organization.rid, []);
	setOrganizationMembers(otherOrganization.rid, []);
});

test("cloud identities persist permissions and credentials", async () => {
	const rid = await (await call("POST", "/cloud-identity/create", {
		enrollmentRid: "ri.resource-policy-manager..enrollment.test",
		cloudProvider: { type: "aws", aws: { preferredName: "analytics" } },
		permissions: { viewerRoleGrants: ["viewer"] }, credentials: { roleArn: "arn:aws:iam::1:role/test" },
	})).json();
	expect(rid).toStartWith("ri.resource-policy-manager.main.cloud-identity.");
	expect((await (await call("GET", `/cloud-identity/${rid}`)).json()).cloudProvider.aws.preferredName).toBe("analytics");
	const bulk = await (await call("POST", "/cloud-identity/get", { cloudIdentityRids: [rid, "missing"] })).json();
	expect(Object.keys(bulk)).toEqual([rid]);
	expect(bulk[rid]).not.toHaveProperty("credentials");
	const updated = await (await call("POST", "/cloud-identity/update-permissions", {
		identityRid: rid, permissions: { importerRoleGrants: ["importer"] },
	})).json();
	expect(updated.permissions.importerRoleGrants).toEqual(["importer"]);
	expect((await (await call("GET", `/cloud-identity/${rid}`)).json()).permissions).toEqual(updated.permissions);
	const noCredentialRid = await (await call("POST", "/cloud-identity/create", {
		enrollmentRid: "ri.resource-policy-manager..enrollment.test",
		cloudProvider: { type: "aws", aws: { preferredName: "unconfigured" } },
	})).json();
	expect(noCredentialRid).not.toBe(rid);
	const credentialResponse = await call("POST", "/cloud-identity/credentials", { rids: [rid, "missing", rid, noCredentialRid] });
	expect(credentialResponse.headers.get("cache-control")).toBe("no-store");
	expect(await credentialResponse.json()).toEqual({ [rid]: { roleArn: "arn:aws:iam::1:role/test" } });
	expect((await call("POST", "/cloud-identity/credentials", { rids: [rid, 1] })).status).toBe(400);
	expect((await call("POST", "/cloud-identity/get", { cloudIdentityRids: rid })).status).toBe(400);
	expect(await (await call("POST", "/cloud-identity/get", [])).json()).toEqual({});
	const stored = await kvGet<{ entries: [string, { rid: string }][] }>("resource-policy-manager", "cloud-identities");
	expect(stored?.entries.some(([key]) => key === rid)).toBe(true);
	const row = await rawCredentialRow("cloud-identity", rid);
	expect(row?.ciphertext).toBeString();
	expect(JSON.stringify(row)).not.toContain("arn:aws:iam::1:role/test");
	expect((await call("POST", "/cloud-identity/update-permissions", { identityRid: rid, permissions: [] })).status).toBe(400);
	expect((await (await call("GET", `/cloud-identity/${rid}`)).json()).permissions).toEqual(updated.permissions);
	expect((await call("POST", "/cloud-identity/create", { enrollmentRid: "enrollment", cloudProvider: { type: "aws" }, permissions: [] })).status).toBe(400);
	const missing = await call("GET", "/cloud-identity/missing");
	expect(missing.status).toBe(404);
	expect((await missing.json()).errorName).toBe("CloudIdentity:IdentityNotFound");
	expect((await call("POST", "/cloud-identity/create", {})).status).toBe(400);
	await putCredential("cloud-identity", rid, { roleArn: "arn:aws:iam::1:role/rotated" });
	const rotated = await call("POST", "/cloud-identity/credentials", { rids: [rid] });
	expect(await rotated.json()).toEqual({ [rid]: { roleArn: "arn:aws:iam::1:role/rotated" } });
	await deleteCredential("cloud-identity", rid);
	expect(await (await call("POST", "/cloud-identity/credentials", { rids: [rid] })).json()).toEqual({});
	await userContext.run({ ...fallbackUser, id: "viewer", isAdmin: false }, async () => {
		expect((await call("POST", "/cloud-identity/credentials", { rids: [rid] })).status).toBe(403);
	});
});
