import { createPrivateKey, X509Certificate } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrate, pg, transaction } from "../db";
import {
	decryptSecret,
	encryptSecret,
	type EncryptedPayload,
} from "../lib/credentials";
import { json, type Service } from "../router";
import { validDnsName } from "./control-panel-domain";
import { currentEnrollmentAccess } from "./enrollment-permissions";

const prefix = "/control-panel/api/customer-managed-domains";
type CertRow = {
	enrollment_rid: string;
	rid: string;
	common_name: string;
	subject_alternative_names: string[];
	signing_request: string;
	private_key_ciphertext: string;
	signed_certificate: string | null;
	status: string;
	expires_at: Date | string | null;
};
type DomainRow = {
	enrollment_rid: string;
	name: string;
	certificate_rid: string | null;
	setup_status: string;
};
const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const dnsName = (v: unknown) => text(v).toLowerCase();
const validCertificateName = (v: string) =>
	validDnsName(v.startsWith("*.") ? v.slice(2) : v);
const cert = async (enrollment: string, rid: string) =>
	(
		(await pg`select * from customer_managed_certificates where enrollment_rid = ${enrollment} and rid = ${rid}`) as CertRow[]
	)[0];
const domains = async (enrollment: string) =>
	(await pg`select * from customer_managed_domains where enrollment_rid = ${enrollment} order by name`) as DomainRow[];
const certificateView = (c: CertRow, enrolledDomains: DomainRow[]) => ({
	rid: c.rid,
	commonName: c.common_name,
	subjectAlternativeNames: c.subject_alternative_names,
	status: c.status,
	activatedDomains: enrolledDomains
		.filter((d) => d.certificate_rid === c.rid && d.setup_status === "COMPLETE")
		.map((d) => d.name),
	expiresAt: c.expires_at ? new Date(c.expires_at).toISOString() : null,
});
const certView = async (c: CertRow) =>
	certificateView(c, await domains(c.enrollment_rid));
const domainView = (d: DomainRow) => ({
	name: d.name,
	status: d.setup_status === "COMPLETE" ? "ACTIVE" : "PENDING",
	certificateRid: d.certificate_rid,
	setupStatus: {
		__typename:
			d.setup_status === "REQUIRED"
				? "CustomEnrollmentDomainSetupRequiredStatus"
				: "CustomEnrollmentDomainSetupNotNeededStatus",
	},
});
const failure = (name: string, status = 400) =>
	json(
		{
			errorCode:
				status === 404
					? "NOT_FOUND"
					: status === 403
						? "PERMISSION_DENIED"
						: status === 409
							? "CONFLICT"
							: "INVALID_ARGUMENT",
			errorName: `CustomerManagedDomain:${name}`,
			errorInstanceId: crypto.randomUUID(),
			parameters: {},
		},
		{ status },
	);
const run = async (args: string[]) => {
	const proc = Bun.spawn(args, { stdout: "pipe", stderr: "pipe" });
	const [stdout, stderr, code] = await Promise.all([
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
		proc.exited,
	]);
	if (code) throw new Error(stderr || `command exited ${code}`);
	return stdout;
};
const certificatePem = (input: unknown) =>
	text((input as { signedCertificate?: unknown })?.signedCertificate) ||
	text(input);
const inspect = (row: CertRow, pem: string) => {
	try {
		const parsed = new X509Certificate(pem);
		const key = createPrivateKey(
			decryptSecret<string>(
				JSON.parse(row.private_key_ciphertext) as EncryptedPayload,
			),
		);
		if (!parsed.checkPrivateKey(key)) return { error: "PublicKeyMismatch" };
		const cn = parsed.subject
			.split("\n")
			.find((line) => line.startsWith("CN="))
			?.slice(3)
			.toLowerCase();
		if (cn !== row.common_name) return { error: "CommonNameMismatch" };
		if (
			row.subject_alternative_names.some(
				(name) => !parsed.subjectAltName?.split(", ").includes(`DNS:${name}`),
			)
		)
			return { error: "SanMismatch" };
		if (
			Date.parse(parsed.validTo) <= Date.now() ||
			Date.parse(parsed.validFrom) > Date.now()
		)
			return { error: "ShortExpiry" };
		return { parsed };
	} catch {
		return { error: "FailedToParse" };
	}
};
const covers = (cert: X509Certificate, name: string) =>
	Boolean(cert.checkHost(name));
const atQuota = async (enrollment: string) => {
	const [{ n }] =
		await pg`select count(*)::int as n from customer_managed_domains where enrollment_rid = ${enrollment}`;
	return n >= Number(process.env.FOSSANTIR_CUSTOM_DOMAIN_LIMIT ?? 20);
};
const refreshStatuses = async (enrollment: string) => {
	await pg`update customer_managed_certificates c set status = case when exists (select 1 from customer_managed_domains d where d.enrollment_rid = c.enrollment_rid and d.certificate_rid = c.rid and d.setup_status = 'COMPLETE') then 'IN_USE' when signed_certificate is not null then 'READY_FOR_USE' else 'PENDING_SIGNED_CERTIFICATE' end where enrollment_rid = ${enrollment}`;
};
const reserved = new Set([
	"activate",
	"availability-status",
	"certificates",
	"create-certificate-signing-request",
	"create-domain",
	"expiring",
	"info-for-dns-setup",
	"migrate",
	"swap-certificates",
]);
const certificateMethods: Record<string, string[]> = {
	"": ["GET", "DELETE"],
	"signing-request": ["GET"],
	"validate-signed-certificate": ["PUT"],
	validate: ["PUT"],
	"submit-signed-certificate": ["PUT"],
	"replace-signed-certificate": ["PUT"],
};

const svc: Service = {
	name: "customer-managed-domains",
	prefix,
	handle: async ({ path, method, body, req }) => {
		const base = path.match(
			/^\/control-panel\/api\/customer-managed-domains\/([^/]+)\/(.+)$/,
		);
		if (!base) return;
		await migrate();
		const enrollment = decodeURIComponent(base[1]);
		const tail = base[2];
		const access = await currentEnrollmentAccess(enrollment);
		if (method === "GET" ? !access.canView && tail !== "availability-status" : !access.canEdit)
			return failure("PermissionDenied", 403);
		const handle = async () => {
			if (tail === "availability-status" && method === "GET") {
				return json(
					!Bun.which("openssl")
						? "INFRASTRUCTURE_NOT_AVAILABLE"
						: (await atQuota(enrollment))
							? "DISABLED_BY_QUOTA"
							: "AVAILABLE",
				);
			}
			if (tail === "certificates" && method === "GET") {
				const list =
					(await pg`select * from customer_managed_certificates where enrollment_rid = ${enrollment} order by created_at, rid`) as CertRow[];
				const enrolledDomains = await domains(enrollment);
				return json(list.map((row) => certificateView(row, enrolledDomains)));
			}
			if (tail === "domains/v2" && method === "GET")
				return json((await domains(enrollment)).map(domainView));
			if (tail === "info-for-dns-setup" && method === "GET") {
				const origin = new URL(process.env.FOSSANTIR_PUBLIC_URL ?? req.url)
					.hostname;
				return json({
					cnameTarget: origin,
					domains: (await domains(enrollment)).map((d) => ({
						domain: d.name,
						cnameTarget: origin,
					})),
				});
			}
			const expiry = tail.match(/^expiring\/([^/]+)$/);
			if (expiry && method === "GET") {
				if (!/^\d+$/.test(expiry[1])) return failure("InvalidDays");
				const days = Number(expiry[1]);
				if (!Number.isSafeInteger(days) || days > 36500)
					return failure("InvalidDays");
				const cutoff = new Date(Date.now() + days * 86_400_000);
				const list =
					(await pg`select * from customer_managed_certificates where enrollment_rid = ${enrollment} and expires_at is not null and expires_at <= ${cutoff} order by expires_at, rid`) as CertRow[];
				const enrolledDomains = await domains(enrollment);
				return json(list.map((row) => certificateView(row, enrolledDomains)));
			}
			if (tail === "create-certificate-signing-request" && method === "POST") {
				const input = (await body()) as Record<string, unknown>;
				const commonName = dnsName(input.commonName);
				const sans = Array.isArray(input.subjectAlternativeNames)
					? [...new Set(input.subjectAlternativeNames.map(dnsName))]
					: [];
				if (
					!validCertificateName(commonName) ||
					sans.some((name) => !validCertificateName(name))
				)
					return failure("InvalidCommonName");
				if (!Bun.which("openssl")) return failure("InfrastructureNotAvailable");
				if (input.shouldCreateDomain === true && (await atQuota(enrollment)))
					return failure("DomainQuotaExceeded", 409);
				const dir = await mkdtemp(join(tmpdir(), "fossantir-csr-"));
				try {
					const key = join(dir, "key.pem");
					const csr = join(dir, "request.pem");
					const escapeSubject = (s: string) =>
						s
							.replaceAll("\\", "\\\\")
							.replaceAll("/", "\\/")
							.replaceAll("\n", " ");
					const subject = [
						["CN", commonName],
						["C", text(input.country)],
						["ST", text(input.state)],
						["L", text(input.locality)],
						["O", text(input.organization)],
						["OU", text(input.organizationalUnit)],
					]
						.filter(([, value]) => value)
						.map(([name, value]) => `/${name}=${escapeSubject(value)}`)
						.join("");
					const args = [
						"openssl",
						"req",
						"-new",
						"-newkey",
						"rsa:2048",
						"-nodes",
						"-keyout",
						key,
						"-out",
						csr,
						"-subj",
						subject,
						"-addext",
						`subjectAltName=${[...new Set([commonName, ...sans])].map((s) => `DNS:${s}`).join(",")}`,
					];
					try {
						await run(args);
					} catch {
						return failure("InvalidSigningRequest");
					}
					const [privateKey, signingRequest] = await Promise.all([
						Bun.file(key).text(),
						Bun.file(csr).text(),
					]);
					const rid = `ri.control-panel.main.certificate.${crypto.randomUUID()}`;
					await pg`insert into customer_managed_certificates (enrollment_rid, rid, common_name, subject_alternative_names, signing_request, private_key_ciphertext) values (${enrollment}, ${rid}, ${commonName}, ${pg.json(sans)}, ${signingRequest}, ${JSON.stringify(encryptSecret(privateKey))})`;
					if (input.shouldCreateDomain === true && validDnsName(commonName))
						await pg`insert into customer_managed_domains (enrollment_rid, name, certificate_rid) values (${enrollment}, ${commonName}, ${rid}) on conflict do nothing`;
					const created = await cert(enrollment, rid);
					return created
						? json(await certView(created))
						: failure("CertificateNotFound", 404);
				} finally {
					await rm(dir, { recursive: true, force: true });
				}
			}
			const certPath = tail.match(
				/^([^/]+)(?:\/(signing-request|validate-signed-certificate|validate|submit-signed-certificate|replace-signed-certificate))?$/,
			);
			if (
				certPath &&
				!reserved.has(decodeURIComponent(certPath[1])) &&
				certificateMethods[certPath[2] ?? ""].includes(method)
			) {
				const rid = decodeURIComponent(certPath[1]);
				const found = await cert(enrollment, rid);
				if (!found) return failure("CertificateNotFound", 404);
				if (!certPath[2] && method === "GET")
					return json(await certView(found));
				if (!certPath[2] && method === "DELETE") {
					if (
						(await domains(enrollment)).some(
							(d) => d.certificate_rid === rid && d.setup_status === "COMPLETE",
						)
					)
						return failure("CertificateInUse", 409);
					await pg`update customer_managed_domains set certificate_rid = null, setup_status = 'REQUIRED' where enrollment_rid = ${enrollment} and certificate_rid = ${rid}`;
					await pg`delete from customer_managed_certificates where enrollment_rid = ${enrollment} and rid = ${rid}`;
					return json(null);
				}
				if (certPath[2] === "signing-request" && method === "GET")
					return json(found.signing_request);
				if (method === "PUT" && certPath[2]) {
					const pem = certificatePem(await body());
					const result = inspect(found, pem);
					if (["validate-signed-certificate", "validate"].includes(certPath[2]))
						return json(
							result.parsed
								? {
										certificateAuthority: result.parsed.issuer,
										expiresAt: new Date(result.parsed.validTo).toISOString(),
									}
								: {
										errors: [
											{
												__typename: `ValidateSignedEnrollmentCertificate${result.error}Error`,
											},
										],
									},
						);
					if (!result.parsed)
						return failure(result.error ?? "InvalidCertificate");
					const parsed = result.parsed;
					const replace = certPath[2] === "replace-signed-certificate";
					if (replace !== Boolean(found.signed_certificate))
						return failure("InvalidCertificateState", 409);
					if (
						(await domains(enrollment)).some(
							(d) =>
								d.certificate_rid === rid &&
								d.setup_status === "COMPLETE" &&
								!covers(parsed, d.name),
						)
					)
						return failure("CertificateDoesNotCoverActiveDomain");
					await pg`update customer_managed_certificates set signed_certificate = ${pem}, expires_at = ${new Date(result.parsed.validTo)} where enrollment_rid = ${enrollment} and rid = ${rid}`;
					await refreshStatuses(enrollment);
					const updated = await cert(enrollment, rid);
					return updated
						? json(await certView(updated))
						: failure("CertificateNotFound", 404);
				}
			}
			const deleteDomain = tail.match(/^domain\/([^/]+)$/);
			if (deleteDomain && method === "DELETE") {
				await pg`delete from customer_managed_domains where enrollment_rid = ${enrollment} and name = ${decodeURIComponent(deleteDomain[1])}`;
				await refreshStatuses(enrollment);
				return json(null);
			}
			const setup = tail.match(/^([^/]+)\/(setup-status|finish-setup)$/);
			if (setup && method === (setup[2] === "setup-status" ? "GET" : "PUT")) {
				const name = decodeURIComponent(setup[1]);
				const found = (await domains(enrollment)).find((d) => d.name === name);
				if (!found) return failure("DomainNotFound", 404);
				if (setup[2] === "setup-status" && method === "GET")
					return json(domainView(found).setupStatus);
				if (setup[2] === "finish-setup" && method === "PUT") {
					await pg`update customer_managed_domains set setup_status = 'PERFORMED' where enrollment_rid = ${enrollment} and name = ${name} and setup_status <> 'COMPLETE'`;
					return json(
						domainView({
							...found,
							setup_status:
								found.setup_status === "COMPLETE" ? "COMPLETE" : "PERFORMED",
						}),
					);
				}
			}
			if (["create-domain", "migrate"].includes(tail) && method === "POST") {
				const input = (await body()) as Record<string, unknown>;
				const name = dnsName(input.domainName ?? input.newDomain);
				const certificateRid = text(input.certificateRid) || null;
				if (!validDnsName(name)) return failure("InvalidDomain");
				if (await atQuota(enrollment))
					return failure("DomainQuotaExceeded", 409);
				if (certificateRid && !(await cert(enrollment, certificateRid)))
					return failure("CertificateNotFound", 404);
				if (tail === "migrate") {
					const existing = dnsName(input.existingDomain);
					const managed = (await domains(enrollment)).some(
						(d) => d.name === existing,
					);
					const registered =
						await pg`select name from control_panel_domains where name = ${existing}`;
					if (!managed && !registered.length)
						return failure("DomainNotFound", 404);
				}
				const created =
					(await pg`insert into customer_managed_domains (enrollment_rid, name, certificate_rid) values (${enrollment}, ${name}, ${certificateRid}) on conflict do nothing returning *`) as DomainRow[];
				return created[0]
					? json(domainView(created[0]))
					: failure("DomainAlreadyExists", 409);
			}
			if (tail === "activate" && method === "PUT") {
				const input = (await body()) as Record<string, unknown>;
				const name = dnsName(input.domainName);
				const rid = text(input.certificateRid);
				const found = await cert(enrollment, rid);
				const parsed =
					found?.signed_certificate &&
					inspect(found, found.signed_certificate).parsed;
				if (!found || !parsed || !validDnsName(name) || !covers(parsed, name))
					return failure("CertificateNotReady");
				const updated =
					(await pg`update customer_managed_domains set certificate_rid = ${rid}, setup_status = 'COMPLETE' where enrollment_rid = ${enrollment} and name = ${name} and setup_status in ('PERFORMED', 'COMPLETE') returning *`) as DomainRow[];
				if (!updated[0]) return failure("DomainSetupNotPerformed");
				await refreshStatuses(enrollment);
				return json(await certView({ ...found, status: "IN_USE" }));
			}
			if (tail === "swap-certificates" && method === "PUT") {
				const input = (await body()) as Record<string, unknown>;
				const previous = text(input.previousCertificateRid);
				const next = text(input.newCertificateRid);
				const found = await cert(enrollment, next);
				if (!found || !(await cert(enrollment, previous)))
					return failure("CertificateNotFound", 404);
				const affected = (await domains(enrollment)).filter(
					(d) => d.certificate_rid === previous,
				);
				const parsed =
					found.signed_certificate &&
					inspect(found, found.signed_certificate).parsed;
				if (!parsed || affected.some((d) => !covers(parsed, d.name)))
					return failure("CertificateNotReady");
				await pg`update customer_managed_domains set certificate_rid = ${next} where enrollment_rid = ${enrollment} and certificate_rid = ${previous}`;
				await refreshStatuses(enrollment);
				return json(
					(await domains(enrollment))
						.filter((d) => d.certificate_rid === next)
						.map(domainView),
				);
			}
		};
		if (method === "GET") return handle();
		return transaction(async () => {
			await pg`select pg_advisory_xact_lock(hashtextextended(${`${prefix}/${enrollment}`}, 0))`;
			return handle();
		});
	},
};
export default svc;
