import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPrivateKey, createPublicKey, X509Certificate } from "node:crypto";
import { object, text } from "./authentication-providers";

const fetchDocument = async (address: string, json: boolean) => {
	const url = new URL(address);
	if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error("invalid identity provider URL");
	const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
	if (!response.ok) throw new Error(`identity provider returned ${response.status}`);
	const content = await response.text();
	if (content.length > 1_000_000) throw new Error("identity provider document is too large");
	return json ? JSON.parse(content) : content;
};
export const discoverOidc = async (request: unknown) => {
	const issuer = text(typeof request === "string" ? request : object(request).issuer).replace(/\/\.well-known\/openid-configuration$/, "").replace(/\/$/, "");
	const metadata = object(await fetchDocument(`${issuer}/.well-known/openid-configuration`, true));
	if (metadata.issuer !== issuer || !text(metadata.authorization_endpoint) || !text(metadata.token_endpoint) || !text(metadata.jwks_uri)) throw new Error("invalid OIDC discovery metadata");
	return { issuer, authorizationEndpoint: text(metadata.authorization_endpoint), tokenEndpoint: text(metadata.token_endpoint), jwkSetUri: text(metadata.jwks_uri), userInfoEndpoint: text(metadata.userinfo_endpoint) || null, endSessionEndpoint: text(metadata.end_session_endpoint) || null };
};
export const fetchJwkSet = async (uri: string) => {
	const result = object(await fetchDocument(uri, true));
	if (!Array.isArray(result.keys)) throw new Error("invalid JWK set");
	for (const key of result.keys) createPublicKey({ key: object(key), format: "jwk" });
	return { keys: result.keys };
};

const parser = `import sys,json,xml.etree.ElementTree as E
s=sys.stdin.read()
if '<!DOCTYPE' in s.upper() or '<!ENTITY' in s.upper(): raise ValueError('DTD forbidden')
r=E.fromstring(s)
ns={'m':'urn:oasis:names:tc:SAML:2.0:metadata','d':'http://www.w3.org/2000/09/xmldsig#'}
e=r if r.tag.endswith('}EntityDescriptor') else r.find('m:EntityDescriptor',ns)
if e is None: raise ValueError('missing EntityDescriptor')
i=e.find('m:IDPSSODescriptor',ns)
if i is None: raise ValueError('missing IDPSSODescriptor')
services=[{'binding':x.attrib.get('Binding',''),'location':x.attrib.get('Location','')} for x in i.findall('m:SingleSignOnService',ns)]
if not e.attrib.get('entityID') or not services: raise ValueError('incomplete SAML metadata')
certs=[''.join(x.itertext()).replace(' ','').replace('\\n','') for x in i.findall('.//d:X509Certificate',ns)]
print(json.dumps({'entityId':e.attrib['entityID'],'singleSignOnServices':services,'certificates':certs,'wantAuthnRequestsSigned':i.attrib.get('WantAuthnRequestsSigned','false')=='true'}))`;
export const samlMetadata = async (request: unknown) => {
	const data = object(request);
	const raw = typeof request === "string" ? request : text(data.metadata ?? data.metadataXml ?? data.xml ?? data.metadataUrl ?? data.url);
	const source = text(data.metadata) || raw;
	const xml = source.trim().startsWith("<") ? source : await fetchDocument(source, false) as string;
	if (xml.length > 1_000_000) throw new Error("SAML metadata is too large");
	const process = Bun.spawn(["python3", "-c", parser], { stdin: new Response(xml), stdout: "pipe", stderr: "pipe" });
	const [output, error, status] = await Promise.all([new Response(process.stdout).text(), new Response(process.stderr).text(), process.exited]);
	if (status !== 0) throw new Error(`invalid SAML metadata: ${error.slice(-200)}`);
	const parsed = JSON.parse(output) as { certificates: string[] };
	for (const certificate of parsed.certificates) new X509Certificate(Buffer.from(certificate, "base64"));
	return { ...parsed, metadata: xml };
};
export const validateKeyStore = (input: unknown) => {
	const data = object(input);
	const certificate = new X509Certificate(text(data.certificate));
	const privateKey = createPrivateKey(text(data.privateKey));
	if (!certificate.checkPrivateKey(privateKey)) throw new Error("certificate does not match private key");
	return { certificate: data.certificate, privateKey: data.privateKey, fingerprint: certificate.fingerprint256, expiresAt: certificate.validTo };
};
export const samlKeyPair = async (entityId: string, request: unknown) => {
	const data = object(request);
	const days = Number(data.validityDays ?? data.validDays ?? 365);
	if (!Number.isInteger(days) || days < 1 || days > 3650) throw new Error("invalid certificate validity");
	const directory = await mkdtemp(join(tmpdir(), "fossantir-saml-"));
	try {
		await writeFile(join(directory, "config"), "[req]\ndistinguished_name=dn\nprompt=no\n[dn]\nCN=fossantir\n");
		const process = Bun.spawn(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-sha256", "-nodes", "-days", String(days), "-config", join(directory, "config"), "-keyout", join(directory, "key"), "-out", join(directory, "cert")], { stdout: "pipe", stderr: "pipe" });
		const [, error, status] = await Promise.all([new Response(process.stdout).text(), new Response(process.stderr).text(), process.exited]);
		if (status !== 0) throw new Error(`certificate generation failed: ${error.slice(-200)}`);
		const [privateKey, certificate] = await Promise.all([readFile(join(directory, "key"), "utf8"), readFile(join(directory, "cert"), "utf8")]);
		const parsed = new X509Certificate(certificate);
		return { entityId, privateKey, certificate, publicKey: parsed.publicKey.export({ type: "spki", format: "pem" }).toString(), fingerprint: parsed.fingerprint256, expiresAt: parsed.validTo };
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
};
