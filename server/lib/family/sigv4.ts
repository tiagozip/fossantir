import { createHash, createHmac } from "node:crypto";

export type SigV4Input = {
	method: string;
	url: URL;
	region: string;
	service: string;
	accessKeyId: string;
	secretAccessKey: string;
	sessionToken?: string;
	headers?: Record<string, string>;
	body?: Uint8Array | string;
	now?: Date;
};

const sha256 = (value: Uint8Array | string) =>
	createHash("sha256").update(value).digest("hex");

const hmac = (key: Buffer | string, value: string) =>
	createHmac("sha256", key).update(value).digest();

const rfc3986 = (value: string) =>
	encodeURIComponent(value).replace(
		/[!'()*]/g,
		(c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
	);

const canonicalPath = (url: URL) =>
	url.pathname
		.split("/")
		.map((segment) => rfc3986(decodeURIComponent(segment)))
		.join("/") || "/";

const canonicalQuery = (url: URL) =>
	[...url.searchParams.entries()]
		.map(([k, v]) => [rfc3986(k), rfc3986(v)] as const)
		.sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : 1) : a[0] < b[0] ? -1 : 1))
		.map(([k, v]) => `${k}=${v}`)
		.join("&");

export const emptyHash = sha256("");

export const signV4 = (input: SigV4Input) => {
	const now = input.now ?? new Date();
	const stamp = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
	const day = stamp.slice(0, 8);
	const payloadHash = input.body ? sha256(input.body) : emptyHash;
	const headers: Record<string, string> = {
		...Object.fromEntries(
			Object.entries(input.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]),
		),
		host: input.url.host,
		"x-amz-date": stamp,
		"x-amz-content-sha256": payloadHash,
	};
	if (input.sessionToken) headers["x-amz-security-token"] = input.sessionToken;
	const names = Object.keys(headers).sort();
	const canonicalHeaders = names
		.map((n) => `${n}:${headers[n].trim().replace(/\s+/g, " ")}\n`)
		.join("");
	const signedHeaders = names.join(";");
	const canonicalRequest = [
		input.method.toUpperCase(),
		canonicalPath(input.url),
		canonicalQuery(input.url),
		canonicalHeaders,
		signedHeaders,
		payloadHash,
	].join("\n");
	const scope = `${day}/${input.region}/${input.service}/aws4_request`;
	const toSign = ["AWS4-HMAC-SHA256", stamp, scope, sha256(canonicalRequest)].join("\n");
	const key = hmac(
		hmac(hmac(hmac(`AWS4${input.secretAccessKey}`, day), input.region), input.service),
		"aws4_request",
	);
	const signature = createHmac("sha256", key).update(toSign).digest("hex");
	headers.authorization = `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
	const { host: _host, ...sendable } = headers;
	return sendable;
};
