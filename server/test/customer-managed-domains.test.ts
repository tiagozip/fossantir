import { beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pg } from "../db";
import { fallbackUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

beforeAll(async () => {
	await loadServices();
});

const enrollment = `ri.control-panel.main.enrollment.${crypto.randomUUID()}`;
const base = `/customer-managed-domains/${enrollment}`;
const operationPaths = [
	"/customer-managed-domains/{enrollmentRid}/{certificateRid}",
	"/customer-managed-domains/{enrollmentRid}/{certificateRid}/replace-signed-certificate",
	"/customer-managed-domains/{enrollmentRid}/{certificateRid}/signing-request",
	"/customer-managed-domains/{enrollmentRid}/{certificateRid}/submit-signed-certificate",
	"/customer-managed-domains/{enrollmentRid}/{certificateRid}/validate",
	"/customer-managed-domains/{enrollmentRid}/{certificateRid}/validate-signed-certificate",
	"/customer-managed-domains/{enrollmentRid}/{domain}/finish-setup",
	"/customer-managed-domains/{enrollmentRid}/{domain}/setup-status",
	"/customer-managed-domains/{enrollmentRid}/activate",
	"/customer-managed-domains/{enrollmentRid}/certificates",
	"/customer-managed-domains/{enrollmentRid}/create-certificate-signing-request",
	"/customer-managed-domains/{enrollmentRid}/create-domain",
	"/customer-managed-domains/{enrollmentRid}/domain/{domain}",
	"/customer-managed-domains/{enrollmentRid}/domains/v2",
	"/customer-managed-domains/{enrollmentRid}/expiring/{days}",
	"/customer-managed-domains/{enrollmentRid}/info-for-dns-setup",
	"/customer-managed-domains/{enrollmentRid}/migrate",
	"/customer-managed-domains/{enrollmentRid}/swap-certificates",
	"/customer-managed-domains/{enrollmentRid}/availability-status",
];
const call = async (
	method: string,
	tail: string,
	input?: unknown,
	expected = 200,
	prefix = base,
) => {
	const path = `${prefix}${tail}`;
	expect(operationPaths.some((template) => new RegExp(`^${template.replace(/\{[^}]+\}/g, "[^/]+")}$`).test(path))).toBe(true);
	const url = new URL(`http://localhost/control-panel/api${path}`);
	const res = await dispatch(
		new Request(url, {
			method,
			headers: { "content-type": "application/json" },
			body: input === undefined ? undefined : JSON.stringify(input),
		}),
		url,
		url.pathname,
	);
	if (!res) throw new Error(`unhandled ${method} ${tail}`);
	const value = await res.json();
	if (res.status !== expected)
		throw new Error(
			`${method} ${tail}: expected ${expected}, got ${res.status}: ${JSON.stringify(value)}`,
		);
	return value;
};
const openssl = async (dir: string, ...args: string[]) => {
	const child = Bun.spawn(["openssl", ...args], {
		cwd: dir,
		stdout: "pipe",
		stderr: "pipe",
	});
	const [code, out, err] = await Promise.all([
		child.exited,
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
	]);
	if (code) throw new Error(err);
	return out;
};

test("customer domain collection routes do not fall through to certificate lookup", async () => {
	for (const [method, tail] of [
		["DELETE", "/certificates"],
		["GET", "/activate/signing-request"],
		["POST", "/unknown-certificate"],
	]) {
		const url = new URL(`http://localhost/control-panel/api${base}${tail}`);
		expect(await dispatch(new Request(url, { method }), url, url.pathname)).toBeUndefined();
	}
});

test("deleting an unused certificate resets its pending domain without affecting another enrollment", async () => {
	const name = "pending.example.test";
	const other = `/customer-managed-domains/${enrollment}-isolation`;
	const created = await call("POST", "/create-certificate-signing-request", {
		commonName: name,
		shouldCreateDomain: true,
	});
	await call("POST", "/create-domain", { domainName: name }, 200, other);
	expect(await call("GET", "/domains/v2")).toMatchObject([
		{ name, certificateRid: created.rid, status: "PENDING" },
	]);
	await call("DELETE", `/${created.rid}`);
	expect(await call("GET", "/domains/v2")).toMatchObject([
		{ name, certificateRid: null, status: "PENDING" },
	]);
	expect(await call("GET", `/${name}/setup-status`)).toEqual({
		__typename: "CustomEnrollmentDomainSetupRequiredStatus",
	});
	await call("DELETE", `/domain/${name}`);
	expect(await call("GET", "/domains/v2")).toEqual([]);
	expect(await call("GET", "/domains/v2", undefined, 200, other)).toMatchObject([
		{ name, certificateRid: null },
	]);
	await call("DELETE", `/domain/${name}`, undefined, 200, other);
});

test("customer domains generate, verify, renew and swap real certificates", async () => {
	const oldLimit = process.env.FOSSANTIR_CUSTOM_DOMAIN_LIMIT;
	process.env.FOSSANTIR_CUSTOM_DOMAIN_LIMIT = "2";
	const dir = await mkdtemp(join(tmpdir(), "fossantir-customer-domain-test-"));
	try {
		const name = "customer.example.test";
		const alias = `alias.${name}`;
		const csrInput = {
			commonName: name,
			subjectAlternativeNames: [alias],
			organization: "Local Tests",
		};
		expect(await call("GET", "/availability-status")).toBe("AVAILABLE");
		await userContext.run({ ...fallbackUser, isAdmin: false }, async () => {
			expect(
				await call("POST", "/create-domain", { domainName: name }, 403),
			).toMatchObject({ errorName: "CustomerManagedDomain:PermissionDenied" });
		});
		expect(
			await call(
				"POST",
				"/create-certificate-signing-request",
				{ commonName: "bad/name" },
				400,
			),
		).toMatchObject({ errorName: "CustomerManagedDomain:InvalidCommonName" });
		await openssl(
			dir,
			"req",
			"-new",
			"-x509",
			"-newkey",
			"rsa:2048",
			"-nodes",
			"-keyout",
			"ca.key",
			"-out",
			"ca.pem",
			"-subj",
			"/CN=Local test CA",
			"-days",
			"30",
		);
		const mint = async (rid: string, days: number) => {
			const csr = await call("GET", `/${rid}/signing-request`);
			expect(csr).toContain("BEGIN CERTIFICATE REQUEST");
			await Bun.write(join(dir, "request.pem"), csr);
			expect(
				await openssl(
					dir,
					"req",
					"-in",
					"request.pem",
					"-verify",
					"-noout",
					"-subject",
				),
			).toContain(name);
			return {
				signedCertificate: await openssl(
					dir,
					"x509",
					"-req",
					"-in",
					"request.pem",
					"-CA",
					"ca.pem",
					"-CAkey",
					"ca.key",
					"-CAcreateserial",
					"-copy_extensions",
					"copy",
					"-days",
					String(days),
				),
			};
		};
		const first = await call(
			"POST",
			"/create-certificate-signing-request",
			csrInput,
		);
		expect(first).toMatchObject({
			commonName: name,
			subjectAlternativeNames: [alias],
			status: "PENDING_SIGNED_CERTIFICATE",
		});
		expect(first).not.toHaveProperty("privateKey");
		const [stored] = await pg`select private_key_ciphertext, signing_request from customer_managed_certificates where enrollment_rid = ${enrollment} and rid = ${first.rid}`;
		expect(stored.signing_request).toContain("BEGIN CERTIFICATE REQUEST");
		expect(stored.private_key_ciphertext).not.toContain("BEGIN PRIVATE KEY");
		expect(await call("GET", `/${first.rid}`, undefined, 404, `/customer-managed-domains/${enrollment}-other`)).toMatchObject({ errorName: "CustomerManagedDomain:CertificateNotFound" });
		expect(await call("GET", `/${first.rid}`)).toEqual(first);
		const second = await call(
			"POST",
			"/create-certificate-signing-request",
			csrInput,
		);
		const firstPem = await mint(first.rid, 2);
		const secondPem = await mint(second.rid, 8);
		expect(
			await call("PUT", `/${first.rid}/validate`, secondPem),
		).toMatchObject({
			errors: [
				{
					__typename:
						"ValidateSignedEnrollmentCertificatePublicKeyMismatchError",
				},
			],
		});
		expect(
			await call("PUT", `/${first.rid}/validate`, {
				signedCertificate: "invalid",
			}),
		).toMatchObject({
			errors: [
				{ __typename: "ValidateSignedEnrollmentCertificateFailedToParseError" },
			],
		});
		const valid = await call("PUT", `/${first.rid}/validate`, firstPem);
		expect(valid.certificateAuthority).toContain("Local test CA");
		expect(
			await call("PUT", `/${first.rid}/validate-signed-certificate`, firstPem),
		).toEqual(valid);
		expect(
			await call(
				"PUT",
				`/${first.rid}/submit-signed-certificate`,
				secondPem,
				400,
			),
		).toMatchObject({ errorName: "CustomerManagedDomain:PublicKeyMismatch" });
		expect(
			await call("PUT", `/${first.rid}/submit-signed-certificate`, firstPem),
		).toMatchObject({ status: "READY_FOR_USE", expiresAt: valid.expiresAt });
		expect(
			(await call("GET", "/expiring/3")).map((c: { rid: string }) => c.rid),
		).toEqual([first.rid]);
		expect(
			await call(
				"PUT",
				`/${first.rid}/replace-signed-certificate`,
				await mint(first.rid, 9),
			),
		).toMatchObject({ status: "READY_FOR_USE" });
		expect(await call("GET", "/expiring/3")).toEqual([]);
		await call("PUT", `/${second.rid}/submit-signed-certificate`, secondPem);

		expect(
			await call("POST", "/create-domain", {
				domainName: name,
				certificateRid: first.rid,
			}),
		).toMatchObject({ name, certificateRid: first.rid });
		expect(await call("GET", `/${name}/setup-status`)).toEqual({
			__typename: "CustomEnrollmentDomainSetupRequiredStatus",
		});
		expect(await call("PUT", `/${name}/finish-setup`)).toMatchObject({
			setupStatus: { __typename: "CustomEnrollmentDomainSetupNotNeededStatus" },
		});
		expect(await call("GET", `/${name}/setup-status`)).toEqual({
			__typename: "CustomEnrollmentDomainSetupNotNeededStatus",
		});
		expect(await call("GET", "/info-for-dns-setup")).toMatchObject({
			domains: [{ domain: name, cnameTarget: expect.any(String) }],
		});
		expect(
			await call("PUT", "/activate", {
				domainName: name,
				certificateRid: first.rid,
			}),
		).toMatchObject({ status: "IN_USE", activatedDomains: [name] });
		expect(
			await call(
				"POST",
				"/migrate",
				{ existingDomain: "missing.example.test", newDomain: alias },
				404,
			),
		).toMatchObject({ errorName: "CustomerManagedDomain:DomainNotFound" });
		expect(
			await call("POST", "/migrate", {
				existingDomain: name,
				newDomain: alias,
			}),
		).toMatchObject({ name: alias, status: "PENDING" });
		expect(await call("GET", "/availability-status")).toBe("DISABLED_BY_QUOTA");
		expect(
			await call(
				"POST",
				"/create-domain",
				{ domainName: "over-quota.example.test" },
				409,
			),
		).toMatchObject({ errorName: "CustomerManagedDomain:DomainQuotaExceeded" });
		expect(await call("GET", "/expiring/NaN", undefined, 400)).toMatchObject({
			errorName: "CustomerManagedDomain:InvalidDays",
		});
		expect(await call("GET", "/domains/v2")).toEqual([
			expect.objectContaining({ name: alias }),
			expect.objectContaining({
				name,
				status: "ACTIVE",
				certificateRid: first.rid,
			}),
		]);
		expect(await call("DELETE", `/${first.rid}`, undefined, 409)).toMatchObject(
			{ errorName: "CustomerManagedDomain:CertificateInUse" },
		);
		expect(
			await call("PUT", "/swap-certificates", {
				previousCertificateRid: first.rid,
				newCertificateRid: second.rid,
			}),
		).toMatchObject([{ name, status: "ACTIVE", certificateRid: second.rid }]);
		expect(await call("GET", "/certificates")).toEqual([
			expect.objectContaining({
				rid: first.rid,
				status: "READY_FOR_USE",
				activatedDomains: [],
			}),
			expect.objectContaining({
				rid: second.rid,
				status: "IN_USE",
				activatedDomains: [name],
			}),
		]);
		expect(
			await call(
				"GET",
				"/certificates",
				undefined,
				200,
				`/customer-managed-domains/${enrollment}-other`,
			),
		).toEqual([]);
		expect(await call("DELETE", `/${first.rid}`)).toBeNull();
		await call("GET", `/${first.rid}`, undefined, 404);
		expect(await call("GET", "/certificates")).toMatchObject([
			{ rid: second.rid },
		]);
		await call("DELETE", `/domain/${name}`);
		expect(await call("GET", "/domains/v2")).toMatchObject([{ name: alias }]);
		expect(await call("GET", "/availability-status")).toBe("AVAILABLE");
		await call("DELETE", `/domain/${alias}`);
		await call("DELETE", `/${second.rid}`);
		expect(await call("GET", "/certificates")).toEqual([]);
		expect(await call("GET", "/domains/v2")).toEqual([]);
	} finally {
		if (oldLimit === undefined)
			delete process.env.FOSSANTIR_CUSTOM_DOMAIN_LIMIT;
		else process.env.FOSSANTIR_CUSTOM_DOMAIN_LIMIT = oldLimit;
		await rm(dir, { recursive: true, force: true });
	}
});

test("domains and certificates are refused to users without a role on the enrollment", async () => {
	const stranger = { ...fallbackUser, id: crypto.randomUUID(), username: "stranger", isAdmin: false, roles: [], directRoles: [], inheritedRoles: [] };
	const paths = ["certificates", "domains/v2", "expiring/30", "info-for-dns-setup", "ri.control-panel.main.certificate.x", "ri.control-panel.main.certificate.x/signing-request", "example.test/setup-status"];
	const get = async (path: string) => {
		const url = new URL(`/control-panel/api${base}/${path}`, "http://localhost");
		const response = await dispatch(new Request(url), url, url.pathname);
		return response?.status;
	};
	for (const path of paths) expect(await userContext.run(stranger, () => get(path))).toBe(403);
	expect(await userContext.run(stranger, () => get("availability-status"))).toBe(200);
	expect(await get("certificates")).toBe(200);
});
