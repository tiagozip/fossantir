import { createHash, createHmac, createSign } from "node:crypto";

const sha256Hex = (data: string | Uint8Array) =>
	createHash("sha256").update(data).digest("hex");

const hmac = (key: string | Buffer, data: string) =>
	createHmac("sha256", key).update(data).digest();

const rfc3986 = (value: string) =>
	encodeURIComponent(value).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

export type SigV4Input = {
	method: string;
	url: URL;
	headers: Record<string, string>;
	body?: string;
	region: string;
	service: string;
	accessKeyId: string;
	secretAccessKey: string;
	sessionToken?: string;
	now?: Date;
	contentSha256Header?: boolean;
};

export const signV4 = (input: SigV4Input) => {
	const date = input.now ?? new Date();
	const amzDate = date.toISOString().replace(/[:-]|\.\d{3}/g, "");
	const day = amzDate.slice(0, 8);
	const payloadHash = sha256Hex(input.body ?? "");
	const headers: Record<string, string> = {};
	for (const [k, v] of Object.entries(input.headers)) headers[k.toLowerCase()] = v.trim();
	headers.host = input.url.host;
	headers["x-amz-date"] = amzDate;
	if (input.sessionToken) headers["x-amz-security-token"] = input.sessionToken;
	if (input.contentSha256Header ?? input.service === "s3")
		headers["x-amz-content-sha256"] = payloadHash;
	const signedNames = Object.keys(headers)
		.filter((k) => k === "host" || k === "content-type" || k.startsWith("x-amz-"))
		.sort();
	const canonicalHeaders = signedNames.map((k) => `${k}:${headers[k]}\n`).join("");
	const signedHeaders = signedNames.join(";");
	const path = input.url.pathname
		.split("/")
		.map((segment) => (input.service === "s3" ? segment : rfc3986(segment)))
		.join("/");
	const query = [...input.url.searchParams.entries()]
		.map(([k, v]) => [rfc3986(k), rfc3986(v)] as const)
		.sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : 1) : a[0] < b[0] ? -1 : 1))
		.map(([k, v]) => `${k}=${v}`)
		.join("&");
	const canonical = [
		input.method.toUpperCase(),
		path || "/",
		query,
		canonicalHeaders,
		signedHeaders,
		payloadHash,
	].join("\n");
	const scope = `${day}/${input.region}/${input.service}/aws4_request`;
	const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256Hex(canonical)].join("\n");
	const key = [day, input.region, input.service, "aws4_request"].reduce<Buffer>(
		(k, part) => hmac(k, part),
		Buffer.from(`AWS4${input.secretAccessKey}`),
	);
	const signature = createHmac("sha256", key).update(toSign).digest("hex");
	const out: Record<string, string> = {
		"x-amz-date": amzDate,
		authorization: `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
	};
	if (input.sessionToken) out["x-amz-security-token"] = input.sessionToken;
	if (headers["x-amz-content-sha256"]) out["x-amz-content-sha256"] = payloadHash;
	return out;
};

const b64url = (value: Buffer | string) =>
	Buffer.from(value).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export const signJwt = (input: {
	privateKey: string;
	claims: Record<string, unknown>;
	keyId?: string;
}) => {
	const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT", ...(input.keyId ? { kid: input.keyId } : {}) }));
	const payload = b64url(JSON.stringify(input.claims));
	const signature = createSign("RSA-SHA256")
		.update(`${header}.${payload}`)
		.sign(input.privateKey);
	return `${header}.${payload}.${b64url(signature)}`;
};
