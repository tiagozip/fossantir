import { randomBytes } from "node:crypto";
import { SAML, ValidateInResponseTo } from "@node-saml/node-saml";
import { transaction, pg } from "../db";
import { createUser, findOidcIdentity, linkOidcIdentity, type Provider } from "./accounts";
import { administration, object, strings, text } from "./authentication-providers";
import { isSecure, publicOrigin, readCookie } from "./auth";

const cookie = "FOSSANTIR_SAML";
const lifetime = 300_000;
const redirectBinding = "urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect";
const pending = new Map<string, { saml: SAML; provider: string; issuer: string; returnTo: string; expires: number }>();
setInterval(() => {
	for (const [state, entry] of pending) if (entry.expires <= Date.now()) pending.delete(state);
}, 60_000).unref();

const client = async (req: Request, provider: Provider) => {
	const { settings } = await administration(provider);
	const metadata = object(settings.identityProviderMetadata);
	const issuer = text(metadata.entityId);
	const entryPoint = Array.isArray(metadata.singleSignOnServices) ? text(metadata.singleSignOnServices.map(object).find((entry) => entry.binding === redirectBinding)?.location) : "";
	const certs = strings(metadata.certificates) ? metadata.certificates : [];
	if (!issuer || !entryPoint || !certs.length) throw new Error("configure signed identity provider metadata first");
	const target = new URL(entryPoint);
	if (target.protocol !== "https:" && !(target.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(target.hostname))) throw new Error("SAML sign-in requires HTTPS");
	const privateKey = text(object(settings.keyStore).privateKey ?? settings.privateKey);
	if (metadata.wantAuthnRequestsSigned && !privateKey) throw new Error("configure a service provider key first");
	return { issuer, saml: new SAML({
		callbackUrl: `${publicOrigin(req)}/login/saml/${provider.id}/callback`,
		issuer: text(settings.entityId) || `urn:fossantir:saml:${provider.id}`,
		idpIssuer: issuer,
		entryPoint,
		idpCert: certs,
		privateKey: privateKey || undefined,
		signatureAlgorithm: "sha256",
		wantAssertionsSigned: true,
		wantAuthnResponseSigned: true,
		validateInResponseTo: ValidateInResponseTo.always,
		requestIdExpirationPeriodMs: lifetime,
		maxAssertionAgeMs: lifetime,
		identifierFormat: null,
	}) };
};

export const startSaml = async (req: Request, provider: Provider, returnTo: string) => {
	const { saml, issuer } = await client(req, provider);
	const state = randomBytes(32).toString("base64url");
	const target = await saml.getAuthorizeUrlAsync(state, {});
	pending.set(state, { saml, issuer, provider: provider.id, returnTo, expires: Date.now() + lifetime });
	return { target, cookie: `${cookie}=${state}; Path=/login/saml; HttpOnly; Max-Age=300; ${isSecure(req) ? "SameSite=None; Secure" : "SameSite=Lax"}` };
};

export const finishSaml = async (req: Request, provider: Provider) => {
	const length = Number(req.headers.get("content-length"));
	if (length > 512_000 || !req.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded")) throw new Error("invalid response form");
	const data = await req.text();
	if (data.length > 512_000) throw new Error("response too large");
	const form = new URLSearchParams(data);
	const state = form.get("RelayState") ?? "";
	const entry = pending.get(state);
	if (!entry || entry.expires <= Date.now() || entry.provider !== provider.id || readCookie(req, cookie) !== state) throw new Error("unknown sign-in request");
	const response = form.get("SAMLResponse") ?? "";
	if (/<!DOCTYPE|<!ENTITY/i.test(Buffer.from(response, "base64").toString("utf8"))) throw new Error("invalid XML");
	const { profile, loggedOut } = await entry.saml.validatePostResponseAsync({ SAMLResponse: response });
	if (!profile?.nameID || loggedOut || profile.issuer !== entry.issuer) throw new Error("invalid identity");
	const assertion = object(object(profile.getAssertion?.()).Assertion);
	const subjects = Array.isArray(assertion.Subject) ? assertion.Subject.map(object) : [];
	const confirmations = subjects.flatMap((subject) => Array.isArray(subject.SubjectConfirmation) ? subject.SubjectConfirmation.map(object) : []);
	const expectedRecipient = `${publicOrigin(req)}/login/saml/${provider.id}/callback`;
	if (!confirmations.some((confirmation) => {
		const values = Array.isArray(confirmation.SubjectConfirmationData) ? confirmation.SubjectConfirmationData.map(object) : [];
		return object(confirmation.$).Method === "urn:oasis:names:tc:SAML:2.0:cm:bearer" && values.some((value) => object(value.$).Recipient === expectedRecipient);
	})) throw new Error("invalid assertion recipient");
	if (!pending.delete(state)) throw new Error("sign-in was already completed");
	const subject = `${entry.issuer}\n${profile.nameID}`;
	const user = await transaction(async () => {
		await pg`select pg_advisory_xact_lock(hashtext(${`${provider.id}:${subject}`}))`;
		const existing = await findOidcIdentity(provider.id, subject);
		if (existing) return existing;
		const { settings } = await administration(provider);
		if (settings.autoCreateUsers === false) throw new Error("no account is linked to this identity");
		const username = `saml-${crypto.randomUUID()}`;
		const created = await createUser({ username, displayName: text(profile.displayName) || profile.nameID, email: text(profile.email) });
		await linkOidcIdentity(provider.id, subject, created.id);
		return created;
	});
	if (user.status !== "active") throw new Error("this account is disabled");
	return { user, returnTo: entry.returnTo };
};
