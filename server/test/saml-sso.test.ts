import { beforeAll, expect, test } from "bun:test";
import { inflateRawSync } from "node:zlib";
import { SignedXml } from "xml-crypto";
import { createAdministrativeProvider, deleteProvider, deleteUser, updateProvider } from "../lib/accounts";
import { authenticate } from "../lib/auth";
import { administration, saveAdministration } from "../lib/authentication-providers";
import { samlKeyPair } from "../lib/identity-provider-metadata";
import { handleLogin } from "../lib/login";
import { migrate } from "../db";

beforeAll(migrate);
const sign = (xml: string, tag: string, privateKey: string) => {
	const xpath = `//*[local-name()='${tag}']`;
	const c14n = "http://www.w3.org/2001/10/xml-exc-c14n#";
	const signer = new SignedXml({ privateKey, canonicalizationAlgorithm: c14n, signatureAlgorithm: "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256" });
	signer.addReference({ xpath, transforms: ["http://www.w3.org/2000/09/xmldsig#enveloped-signature", c14n], digestAlgorithm: "http://www.w3.org/2001/04/xmlenc#sha256" });
	signer.computeSignature(xml, { location: { reference: `${xpath}/*[local-name()='Issuer']`, action: "after" } });
	return signer.getSignedXml();
};
const call = async (req: Request) => {
	const url = new URL(req.url);
	const res = await handleLogin(req, url, url.pathname);
	if (!res) throw new Error("unhandled login request");
	return res;
};

test("sign in through a SAML identity provider with a signed assertion", async () => {
	const provider = await createAdministrativeProvider("saml", "Test IdP");
	const idp = "https://identity.example.test";
	const sp = `urn:test:sp:${provider.id}`;
	const pair = await samlKeyPair("identity.example.test", {});
	const subject = `external-${crypto.randomUUID()}`;
	let userId: string | undefined;
	try {
		const data = await administration(provider);
		data.settings = { entityId: sp, autoCreateUsers: true, identityProviderMetadata: { entityId: idp, certificates: [pair.certificate], singleSignOnServices: [{ binding: "urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect", location: `${idp}/sso` }] } };
		await saveAdministration(provider.id, data);
		await updateProvider(provider.id, { enabled: true });
		const start = new URL(`https://localhost/login/saml/${provider.id}`);
		const begin = await call(new Request(start));
		expect(begin.status).toBe(302);
		const target = new URL(begin.headers.get("location")!);
		expect(target.origin + target.pathname).toBe(`${idp}/sso`);
		const xml = inflateRawSync(Buffer.from(target.searchParams.get("SAMLRequest")!, "base64")).toString();
		expect(xml).toContain(sp);
		const requestId = xml.match(/ ID="([^"]+)"/)![1];
		const acs = xml.match(/ AssertionConsumerServiceURL="([^"]+)"/)![1];
		const state = target.searchParams.get("RelayState")!;
		const browser = begin.headers.get("set-cookie")!.split(";")[0];
		const now = new Date().toISOString();
		const until = new Date(Date.now() + 240_000).toISOString();
		const assertion = `<saml:Assertion xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="_${crypto.randomUUID()}" Version="2.0" IssueInstant="${now}"><saml:Issuer>${idp}</saml:Issuer><saml:Subject><saml:NameID>${subject}</saml:NameID><saml:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer"><saml:SubjectConfirmationData InResponseTo="${requestId}" Recipient="${acs}" NotOnOrAfter="${until}"/></saml:SubjectConfirmation></saml:Subject><saml:Conditions NotBefore="${now}" NotOnOrAfter="${until}"><saml:AudienceRestriction><saml:Audience>${sp}</saml:Audience></saml:AudienceRestriction></saml:Conditions><saml:AuthnStatement AuthnInstant="${now}"/></saml:Assertion>`;
		const response = `<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" ID="_${crypto.randomUUID()}" Version="2.0" IssueInstant="${now}" Destination="${acs}" InResponseTo="${requestId}"><saml:Issuer xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion">${idp}</saml:Issuer><samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status>${sign(assertion, "Assertion", pair.privateKey)}</samlp:Response>`;
		const signed = sign(response, "Response", pair.privateKey);
		const submit = (value: string, cookie: string) => call(new Request(acs, { method: "POST", headers: { cookie, origin: idp }, body: new URLSearchParams({ RelayState: state, SAMLResponse: Buffer.from(value).toString("base64") }) }));
		expect((await submit(signed, "")).status).toBe(401);
		const result = await submit(signed, browser);
		expect(result.status).toBe(302);
		expect(result.headers.get("location")).toBe("/workspace/compass");
		const session = result.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
		const auth = await authenticate(new Request("https://localhost/workspace/compass", { headers: { cookie: session } }));
		expect(auth.kind).toBe("session");
		if (auth.kind !== "session") throw new Error("missing session");
		userId = auth.user.id;
		expect(auth.user.displayName).toBe(subject);
		expect((await submit(signed, browser)).status).toBe(401);
	} finally {
		if (userId) await deleteUser(userId);
		await deleteProvider(provider.id);
	}
});
