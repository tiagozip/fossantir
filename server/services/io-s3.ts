import {
	createHash,
	createHmac,
	randomBytes,
	randomUUID,
	timingSafeEqual,
} from "node:crypto";
import {
	authorize as authorizeResource,
	rawReadAllowed,
	READ,
	readabilityFor,
	WRITE,
} from "../lib/access";
import { asCurrent, getUser } from "../lib/accounts";
import { authenticate } from "../lib/auth";
import { getCredential, putCredential } from "../lib/credentials";
import type { CurrentUser } from "../lib/current-user";
import { consumeRateLimit, rateLimitResponse } from "../lib/rate-limit";
import {
	branches,
	type DataFile,
	fileBody,
	fileData,
	files,
	filesOf,
	notifyTransactionCommit,
	resources,
	scheduleFlush,
	type Transaction,
	transactions,
	txnsOf,
} from "../lib/store";
import type { Ctx, Service } from "../router";

const prefix = "/io/s3/api";
const maxSkewMs = 15 * 60 * 1000;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

type Principal = { userId: string; username: string };

type Failure = {
	status: number;
	code: string;
	message: string;
};

const failures = {
	accessDenied: (message = "Access Denied"): Failure => ({
		status: 403,
		code: "AccessDenied",
		message,
	}),
	badSignature: (): Failure => ({
		status: 403,
		code: "SignatureDoesNotMatch",
		message:
			"The request signature we calculated does not match the signature you provided.",
	}),
	badKey: (): Failure => ({
		status: 403,
		code: "InvalidAccessKeyId",
		message:
			"The AWS access key Id you provided does not exist in our records.",
	}),
	skew: (): Failure => ({
		status: 403,
		code: "RequestTimeTooSkewed",
		message:
			"The difference between the request time and the server's time is too large.",
	}),
	expired: (): Failure => ({
		status: 403,
		code: "ExpiredToken",
		message: "Request has expired",
	}),
	noBucket: (message = "The specified bucket does not exist"): Failure => ({
		status: 404,
		code: "NoSuchBucket",
		message,
	}),
	noKey: (): Failure => ({
		status: 404,
		code: "NoSuchKey",
		message: "The specified key does not exist.",
	}),
	noUpload: (): Failure => ({
		status: 404,
		code: "NoSuchUpload",
		message: "The specified multipart upload does not exist.",
	}),
	invalidRange: (): Failure => ({
		status: 416,
		code: "InvalidRange",
		message: "The requested range is not satisfiable",
	}),
	malformed: (): Failure => ({
		status: 400,
		code: "MalformedXML",
		message:
			"The XML you provided was not well-formed or did not validate against our published schema.",
	}),
	invalidArgument: (message: string): Failure => ({
		status: 400,
		code: "InvalidArgument",
		message,
	}),
	invalidPart: (): Failure => ({
		status: 400,
		code: "InvalidPart",
		message:
			"One or more of the specified parts could not be found or the entity tag did not match.",
	}),
	invalidPartOrder: (): Failure => ({
		status: 400,
		code: "InvalidPartOrder",
		message: "The list of parts was not in ascending order.",
	}),
	badDigest: (): Failure => ({
		status: 400,
		code: "BadDigest",
		message: "The Content-MD5 you specified did not match what we received.",
	}),
	badHash: (): Failure => ({
		status: 400,
		code: "XAmzContentSHA256Mismatch",
		message:
			"The provided x-amz-content-sha256 header does not match what was computed.",
	}),
	method: (): Failure => ({
		status: 405,
		code: "MethodNotAllowed",
		message: "The specified method is not allowed against this resource.",
	}),
};

const escapeXml = (value: string) =>
	value
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&apos;");

const unescapeXml = (value: string) =>
	value
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&quot;/g, '"')
		.replace(/&apos;/g, "'")
		.replace(/&amp;/g, "&");

const xml = (body: string, init: ResponseInit = {}) =>
	new Response(`<?xml version="1.0" encoding="UTF-8"?>\n${body}`, {
		...init,
		headers: {
			"content-type": "application/xml",
			"x-amz-request-id": randomUUID(),
			...(init.headers ?? {}),
		},
	});

const failureResponse = (failure: Failure, resource: string, head: boolean) => {
	const requestId = randomUUID();
	if (head)
		return new Response(null, {
			status: failure.status,
			headers: { "x-amz-request-id": requestId },
		});
	return xml(
		`<Error><Code>${failure.code}</Code><Message>${escapeXml(failure.message)}</Message><Resource>${escapeXml(resource)}</Resource><RequestId>${requestId}</RequestId></Error>`,
		{ status: failure.status },
	);
};

class S3Failure extends Error {
	constructor(readonly failure: Failure) {
		super(failure.code);
	}
}

const fail = (failure: Failure): never => {
	throw new S3Failure(failure);
};

const sha256Hex = (data: string | Uint8Array) =>
	createHash("sha256").update(data).digest("hex");

const md5Hex = (data: Uint8Array) =>
	createHash("md5").update(data).digest("hex");

const hmac = (key: string | Buffer, data: string) =>
	createHmac("sha256", key).update(data).digest();

const rfc3986 = (value: string) =>
	encodeURIComponent(value).replace(
		/[!'()*]/g,
		(char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
	);

const masterSecret = async () => {
	const existing = getCredential<{ secret: string }>("io-s3", "master");
	if (existing) return existing.secret;
	const secret = randomBytes(32).toString("hex");
	await putCredential("io-s3", "master", { secret });
	return secret;
};

const alphanumeric = (data: Buffer) =>
	data.toString("base64").replace(/[^A-Za-z0-9]/g, "");

const secretFor = async (accessKeyId: string) => {
	const master = await masterSecret();
	let secret = alphanumeric(hmac(master, `s3-secret:${accessKeyId}`));
	for (let round = 1; secret.length < 40; round++)
		secret += alphanumeric(hmac(master, `s3-secret:${accessKeyId}:${round}`));
	return secret.slice(0, 40);
};

export const issueS3Keys = async (
	user: Pick<CurrentUser, "id" | "username">,
) => {
	const accessKeyId = `FSAK${sha256Hex(user.id).slice(0, 16).toUpperCase()}`;
	await putCredential<Principal>("io-s3-keys", accessKeyId, {
		userId: user.id,
		username: user.username,
	});
	return { accessKeyId, secretAccessKey: await secretFor(accessKeyId) };
};

const canonicalUri = (pathname: string) =>
	pathname
		.split("/")
		.map((segment) => rfc3986(decodeURIComponent(segment)))
		.join("/");

const canonicalQuery = (url: URL, skip?: string) =>
	[...url.searchParams.entries()]
		.filter(([name]) => name !== skip)
		.map(([name, value]) => [rfc3986(name), rfc3986(value)] as const)
		.sort((a, b) =>
			a[0] === b[0]
				? a[1] < b[1]
					? -1
					: 1
				: a[0] < b[0]
					? -1
					: 1,
		)
		.map(([name, value]) => `${name}=${value}`)
		.join("&");

type SigParts = {
	accessKeyId: string;
	date: string;
	region: string;
	service: string;
	signedHeaders: string[];
	signature: string;
	amzDate: string;
	presigned: boolean;
	expires: number;
};

const credentialOf = (value: string) => {
	const [accessKeyId, date, region, service, terminator] = value.split("/");
	if (terminator !== "aws4_request" || !accessKeyId || !date) return undefined;
	return { accessKeyId, date, region, service };
};

const parseSignature = (req: Request, url: URL): SigParts | undefined => {
	const header = req.headers.get("authorization");
	if (header?.startsWith("AWS4-HMAC-SHA256")) {
		const match = header.match(
			/^AWS4-HMAC-SHA256\s+Credential=([^,\s]+),\s*SignedHeaders=([^,\s]+),\s*Signature=([0-9a-fA-F]+)\s*$/,
		);
		const credential = match ? credentialOf(match[1]) : undefined;
		if (!match || !credential) return undefined;
		return {
			...credential,
			signedHeaders: match[2].split(";"),
			signature: match[3].toLowerCase(),
			amzDate: req.headers.get("x-amz-date") ?? "",
			presigned: false,
			expires: 0,
		};
	}
	if (url.searchParams.get("X-Amz-Algorithm") !== "AWS4-HMAC-SHA256")
		return undefined;
	const credential = credentialOf(url.searchParams.get("X-Amz-Credential") ?? "");
	if (!credential) return undefined;
	return {
		...credential,
		signedHeaders: (url.searchParams.get("X-Amz-SignedHeaders") ?? "host").split(
			";",
		),
		signature: (url.searchParams.get("X-Amz-Signature") ?? "").toLowerCase(),
		amzDate: url.searchParams.get("X-Amz-Date") ?? "",
		presigned: true,
		expires: Number(url.searchParams.get("X-Amz-Expires") ?? 0),
	};
};

const parseAmzDate = (value: string) => {
	const match = value.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
	if (!match) return Number.NaN;
	return Date.UTC(
		+match[1],
		+match[2] - 1,
		+match[3],
		+match[4],
		+match[5],
		+match[6],
	);
};

const verifySignature = async (
	req: Request,
	url: URL,
	parts: SigParts,
): Promise<Principal> => {
	const principal = getCredential<Principal>("io-s3-keys", parts.accessKeyId);
	if (!principal) return fail(failures.badKey());
	if (parts.service !== "s3") return fail(failures.badSignature());
	const signedAt = parseAmzDate(parts.amzDate);
	if (Number.isNaN(signedAt))
		return fail(failures.accessDenied("missing or malformed x-amz-date"));
	if (parts.presigned) {
		if (Date.now() > signedAt + parts.expires * 1000)
			return fail(failures.expired());
	} else if (Math.abs(Date.now() - signedAt) > maxSkewMs)
		return fail(failures.skew());
	const headers = parts.signedHeaders
		.map(
			(name) =>
				`${name}:${(req.headers.get(name) ?? "").trim().replace(/\s+/g, " ")}\n`,
		)
		.join("");
	const payloadHash = parts.presigned
		? (url.searchParams.get("x-amz-content-sha256") ?? "UNSIGNED-PAYLOAD")
		: (req.headers.get("x-amz-content-sha256") ??
			sha256Hex(new Uint8Array(await req.clone().arrayBuffer())));
	const canonical = [
		req.method,
		canonicalUri(url.pathname),
		canonicalQuery(url, parts.presigned ? "X-Amz-Signature" : undefined),
		headers,
		parts.signedHeaders.join(";"),
		payloadHash,
	].join("\n");
	const scope = `${parts.date}/${parts.region}/${parts.service}/aws4_request`;
	const toSign = `AWS4-HMAC-SHA256\n${parts.amzDate}\n${scope}\n${sha256Hex(canonical)}`;
	const key = hmac(
		hmac(
			hmac(
				hmac(`AWS4${await secretFor(parts.accessKeyId)}`, parts.date),
				parts.region,
			),
			parts.service,
		),
		"aws4_request",
	);
	const expected = Buffer.from(hmac(key, toSign).toString("hex"));
	const given = Buffer.from(parts.signature);
	if (expected.length !== given.length || !timingSafeEqual(expected, given))
		return fail(failures.badSignature());
	return principal;
};

const authorize = async (req: Request, url: URL): Promise<Principal> => {
	const parts = parseSignature(req, url);
	if (parts) return verifySignature(req, url, parts);
	if (req.headers.get("authorization")?.startsWith("AWS4-HMAC-SHA256"))
		return fail(failures.accessDenied("malformed authorization header"));
	const auth = await authenticate(req);
	if (auth.kind === "session" || auth.kind === "token")
		return { userId: auth.user.id, username: auth.user.username };
	return fail(failures.accessDenied());
};

const decodeAwsChunked = (data: Uint8Array) => {
	const chunks: Uint8Array[] = [];
	let offset = 0;
	while (offset < data.length) {
		let end = offset;
		while (end < data.length && data[end] !== 0x0d) end++;
		const size = Number.parseInt(
			decoder.decode(data.subarray(offset, end)).split(";")[0],
			16,
		);
		if (Number.isNaN(size)) return fail(failures.malformed());
		offset = end + 2;
		if (size === 0) break;
		chunks.push(data.subarray(offset, offset + size));
		offset += size + 2;
	}
	return new Uint8Array(Buffer.concat(chunks));
};

const readBody = async (req: Request) => {
	if (req.method !== "PUT" && req.method !== "POST") return new Uint8Array();
	const raw = new Uint8Array(await req.arrayBuffer());
	const declared = req.headers.get("x-amz-content-sha256");
	if (declared?.startsWith("STREAMING-")) return decodeAwsChunked(raw);
	if (
		declared &&
		/^[0-9a-f]{64}$/i.test(declared) &&
		sha256Hex(raw) !== declared.toLowerCase()
	)
		return fail(failures.badHash());
	const md5 = req.headers.get("content-md5");
	if (md5 && createHash("md5").update(raw).digest("base64") !== md5)
		return fail(failures.badDigest());
	return raw;
};

const bytesOf = (file: DataFile): Uint8Array => {
	const data = fileData(file);
	return typeof data === "string" ? encoder.encode(data) : data;
};

const contentTypes: Record<string, string> = {
	csv: "text/csv",
	json: "application/json",
	txt: "text/plain",
	xml: "application/xml",
	html: "text/html",
	jsonl: "application/x-ndjson",
};

const contentTypeOf = (key: string) =>
	contentTypes[key.split(".").pop()?.toLowerCase() ?? ""] ??
	"application/octet-stream";

type Target = { datasetRid: string; branch: string };

const findDataset = (bucket: string) =>
	resources.find(
		(resource) =>
			resource.type === "dataset" &&
			(resource.rid === bucket || resource.name === bucket),
	);

const accountOf = async (principal: Principal) => {
	const account = await getUser(principal.userId);
	if (!account || account.status !== "active") return fail(failures.accessDenied());
	return asCurrent(account);
};

const gate = async (
	principal: Principal,
	bucket: string,
	branch: string,
	operation: typeof READ | typeof WRITE,
) => {
	const dataset = findDataset(bucket);
	if (!dataset) return;
	const user = await accountOf(principal);
	const decision = await authorizeResource(dataset.rid, operation, user);
	if (!decision.allowed)
		return fail(
			decision.reason === "organization" || decision.reason === "disabled"
				? failures.noBucket()
				: failures.accessDenied(),
		);
	if (operation === READ && !rawReadAllowed(dataset.rid, branch))
		return fail(failures.accessDenied());
};

const resolveBucket = (bucket: string, branch: string): Target => {
	const dataset = findDataset(bucket);
	if (!dataset) return fail(failures.noBucket());
	if (
		!branches.some(
			(item) => item.datasetRid === dataset.rid && item.id === branch,
		)
	)
		return fail(failures.noBucket("The specified branch does not exist"));
	return { datasetRid: dataset.rid, branch };
};

const resolveWriteBucket = (bucket: string, branch: string): Target => {
	const dataset = findDataset(bucket);
	if (!dataset) return fail(failures.noBucket());
	if (
		!branches.some(
			(item) => item.datasetRid === dataset.rid && item.id === branch,
		)
	)
		branches.push({
			id: branch,
			rid: `ri.foundry.main.branch.${randomUUID()}`,
			datasetRid: dataset.rid,
			parentBranchId: "master",
			createdAt: new Date().toISOString(),
		});
	return { datasetRid: dataset.rid, branch };
};

const visibleFiles = ({ datasetRid, branch }: Target) => {
	const committed = txnsOf(datasetRid).filter(
		(txn) => txn.branchId === branch && txn.status === "COMMITTED",
	);
	const snapshot = committed.findLastIndex((txn) => txn.type === "SNAPSHOT");
	const visible = snapshot < 0 ? committed : committed.slice(snapshot);
	const all = filesOf(datasetRid);
	const byPath = new Map<string, DataFile>();
	for (const txn of visible)
		for (const file of all)
			if (file.transactionRid === txn.rid) byPath.set(file.path, file);
	return [...byPath.values()].sort((a, b) =>
		a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
	);
};

const modifiedAt = (file: DataFile) => {
	const txn = transactions.find((item) => item.rid === file.transactionRid);
	return new Date(txn?.closedAt ?? txn?.startedAt ?? Date.now());
};

const writeObject = (target: Target, key: string, data: Uint8Array) => {
	const txn: Transaction = {
		rid: `ri.foundry.main.transaction.${randomUUID()}`,
		datasetRid: target.datasetRid,
		branchId: target.branch,
		status: "OPEN",
		type: "UPDATE",
		startedAt: new Date().toISOString(),
		closedAt: null,
	};
	transactions.push(txn);
	files.push({
		path: key,
		datasetRid: target.datasetRid,
		transactionRid: txn.rid,
		sizeBytes: data.byteLength,
		...fileBody(data),
	});
	txn.status = "COMMITTED";
	txn.closedAt = new Date().toISOString();
	const resource = resources.find((item) => item.rid === target.datasetRid);
	if (resource) resource.updatedAt = txn.closedAt;
	notifyTransactionCommit(target.datasetRid);
	scheduleFlush();
	return md5Hex(data);
};

const deleteObject = (target: Target, key: string) => {
	const rids = new Set(
		txnsOf(target.datasetRid)
			.filter((txn) => txn.branchId === target.branch)
			.map((txn) => txn.rid),
	);
	for (let index = files.length - 1; index >= 0; index--) {
		const file = files[index];
		if (file.datasetRid !== target.datasetRid || file.path !== key) continue;
		if (rids.has(file.transactionRid)) files.splice(index, 1);
	}
	scheduleFlush();
};

type Entry =
	| { kind: "object"; key: string; file: DataFile }
	| { kind: "prefix"; key: string };

const listObjects = (target: Target, bucket: string, url: URL) => {
	const q = url.searchParams;
	const v2 = q.get("list-type") === "2";
	const wanted = q.get("prefix") ?? "";
	const delimiter = q.get("delimiter") ?? "";
	const maxKeysRaw = q.get("max-keys");
	const maxKeys = maxKeysRaw === null ? 1000 : Number(maxKeysRaw);
	if (!Number.isInteger(maxKeys) || maxKeys < 0)
		return fail(
			failures.invalidArgument(
				"Provided max-keys not an integer or within integer range",
			),
		);
	const limit = Math.min(maxKeys, 1000);
	const token = q.get("continuation-token");
	let after = q.get("start-after") ?? q.get("marker") ?? "";
	if (v2 && token) after = Buffer.from(token, "base64url").toString("utf8");
	const urlEncode = q.get("encoding-type") === "url";
	const enc = (value: string) =>
		urlEncode ? rfc3986(value).replace(/%2F/g, "/") : escapeXml(value);
	const entries: Entry[] = [];
	const seen = new Set<string>();
	for (const file of visibleFiles(target)) {
		if (!file.path.startsWith(wanted)) continue;
		const rest = file.path.slice(wanted.length);
		const cut = delimiter ? rest.indexOf(delimiter) : -1;
		if (cut < 0) {
			entries.push({ kind: "object", key: file.path, file });
			continue;
		}
		const common = `${wanted}${rest.slice(0, cut + delimiter.length)}`;
		if (seen.has(common)) continue;
		seen.add(common);
		entries.push({ kind: "prefix", key: common });
	}
	const remaining = entries.filter((entry) => entry.key > after);
	const page = remaining.slice(0, limit);
	const truncated = remaining.length > page.length;
	const last = page.at(-1)?.key;
	const contents = page
		.map((entry) => {
			if (entry.kind !== "object") return "";
			const bytes = bytesOf(entry.file);
			return `<Contents><Key>${enc(entry.key)}</Key><LastModified>${modifiedAt(entry.file).toISOString()}</LastModified><ETag>"${md5Hex(bytes)}"</ETag><Size>${bytes.byteLength}</Size><StorageClass>STANDARD</StorageClass></Contents>`;
		})
		.join("");
	const prefixes = page
		.map((entry) =>
			entry.kind === "prefix"
				? `<CommonPrefixes><Prefix>${enc(entry.key)}</Prefix></CommonPrefixes>`
				: "",
		)
		.join("");
	const cursor =
		truncated && last
			? v2
				? `<NextContinuationToken>${Buffer.from(last).toString("base64url")}</NextContinuationToken>`
				: `<NextMarker>${enc(last)}</NextMarker>`
			: "";
	const startAfter = q.get("start-after");
	const echo = v2
		? `${token ? `<ContinuationToken>${escapeXml(token)}</ContinuationToken>` : ""}${startAfter ? `<StartAfter>${enc(startAfter)}</StartAfter>` : ""}<KeyCount>${page.length}</KeyCount>`
		: `<Marker>${enc(q.get("marker") ?? "")}</Marker>`;
	return xml(
		`<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Name>${escapeXml(bucket)}</Name><Prefix>${enc(wanted)}</Prefix>${delimiter ? `<Delimiter>${escapeXml(delimiter)}</Delimiter>` : ""}${urlEncode ? "<EncodingType>url</EncodingType>" : ""}<MaxKeys>${limit}</MaxKeys>${echo}<IsTruncated>${truncated}</IsTruncated>${cursor}${contents}${prefixes}</ListBucketResult>`,
	);
};

const parseRange = (header: string, size: number) => {
	const match = header.match(/^bytes=(\d*)-(\d*)$/);
	if (!match || (match[1] === "" && match[2] === "")) return undefined;
	if (match[1] === "") {
		const suffix = Number(match[2]);
		if (suffix === 0 || size === 0) return null;
		return { start: Math.max(0, size - suffix), end: size - 1 };
	}
	const start = Number(match[1]);
	const end = match[2] === "" ? size - 1 : Math.min(Number(match[2]), size - 1);
	if (start >= size || end < start) return null;
	return { start, end };
};

const getObject = (
	file: DataFile,
	key: string,
	req: Request,
	head: boolean,
) => {
	const bytes = bytesOf(file);
	const headers = {
		"content-type": contentTypeOf(key),
		"x-content-type-options": "nosniff",
		"content-security-policy": "default-src 'none'; sandbox",
		"content-disposition": "attachment",
		etag: `"${md5Hex(bytes)}"`,
		"last-modified": modifiedAt(file).toUTCString(),
		"accept-ranges": "bytes",
		"x-amz-request-id": randomUUID(),
	};
	const rangeHeader = req.headers.get("range");
	const range = rangeHeader
		? parseRange(rangeHeader, bytes.byteLength)
		: undefined;
	if (range === null) return fail(failures.invalidRange());
	if (!range)
		return new Response(head ? null : bytes, {
			headers: { ...headers, "content-length": String(bytes.byteLength) },
		});
	const slice = bytes.subarray(range.start, range.end + 1);
	return new Response(head ? null : slice, {
		status: 206,
		headers: {
			...headers,
			"content-length": String(slice.byteLength),
			"content-range": `bytes ${range.start}-${range.end}/${bytes.byteLength}`,
		},
	});
};

type Upload = {
	datasetRid: string;
	branch: string;
	key: string;
	userId: string;
	parts: Map<number, Uint8Array>;
};

const uploads = new Map<string, Upload>();

const blocks = (body: string, tag: string) =>
	[...body.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "g"))].map(
		(match) => match[1],
	);

const tagValue = (body: string, tag: string) => {
	const found = blocks(body, tag)[0];
	return found === undefined ? undefined : unescapeXml(found.trim());
};

const copyObject = async (
	header: string,
	target: Target,
	key: string,
	branch: string,
	principal: Principal,
) => {
	const decoded = decodeURIComponent(header.split("?")[0]).replace(/^\/+/, "");
	const slash = decoded.indexOf("/");
	if (slash < 1)
		return fail(
			failures.invalidArgument(
				"Copy Source must mention the source bucket and key: sourcebucket/sourcekey",
			),
		);
	await gate(principal, decoded.slice(0, slash), branch, READ);
	const source = resolveBucket(decoded.slice(0, slash), branch);
	const original = visibleFiles(source).find(
		(file) => file.path === decoded.slice(slash + 1),
	);
	if (!original) return fail(failures.noKey());
	const etag = writeObject(target, key, new Uint8Array(bytesOf(original)));
	return xml(
		`<CopyObjectResult><LastModified>${new Date().toISOString()}</LastModified><ETag>"${etag}"</ETag></CopyObjectResult>`,
	);
};

const requireUpload = (id: string | null, target: Target, key: string) => {
	const upload = id ? uploads.get(id) : undefined;
	if (
		!upload ||
		upload.datasetRid !== target.datasetRid ||
		upload.branch !== target.branch ||
		upload.key !== key
	)
		return fail(failures.noUpload());
	return upload;
};

const completeUpload = (
	id: string,
	upload: Upload,
	body: string,
	bucket: string,
) => {
	const listed = blocks(body, "Part").map((part) => ({
		number: Number(tagValue(part, "PartNumber")),
		etag: (tagValue(part, "ETag") ?? "").replace(/"/g, ""),
	}));
	if (!listed.length || listed.some((part) => !Number.isInteger(part.number)))
		return fail(failures.malformed());
	if (listed.some((part, index) => index > 0 && part.number <= listed[index - 1].number))
		return fail(failures.invalidPartOrder());
	const chunks = listed.map((part) => {
		const data = upload.parts.get(part.number);
		if (!data || (part.etag && part.etag !== md5Hex(data)))
			return fail(failures.invalidPart());
		return data;
	});
	const etag = writeObject(
		{ datasetRid: upload.datasetRid, branch: upload.branch },
		upload.key,
		new Uint8Array(Buffer.concat(chunks)),
	);
	uploads.delete(id);
	return xml(
		`<CompleteMultipartUploadResult><Location>${escapeXml(`${prefix}/${bucket}/${upload.key}`)}</Location><Bucket>${escapeXml(bucket)}</Bucket><Key>${escapeXml(upload.key)}</Key><ETag>"${etag}"</ETag></CompleteMultipartUploadResult>`,
	);
};

const noContent = () =>
	new Response(null, {
		status: 204,
		headers: { "x-amz-request-id": randomUUID() },
	});

const bucketRoute = async (ctx: Ctx, bucket: string, principal: Principal) => {
	const { req, url, method } = ctx;
	const branch = url.searchParams.get("branch") ?? "master";
	if (method === "POST" && url.searchParams.has("delete")) {
		await gate(principal, bucket, branch, WRITE);
		const target = resolveWriteBucket(bucket, branch);
		const body = decoder.decode(await readBody(req));
		const keys = blocks(body, "Object").map((object) => tagValue(object, "Key"));
		if (!keys.length || keys.length > 1000 || keys.includes(undefined))
			return fail(failures.malformed());
		for (const key of keys as string[]) deleteObject(target, key);
		const quiet = tagValue(body, "Quiet") === "true";
		return xml(
			`<DeleteResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">${quiet ? "" : (keys as string[]).map((key) => `<Deleted><Key>${escapeXml(key)}</Key></Deleted>`).join("")}</DeleteResult>`,
		);
	}
	if (method === "HEAD") {
		await gate(principal, bucket, branch, READ);
		resolveBucket(bucket, branch);
		return new Response(null, {
			headers: { "x-amz-request-id": randomUUID() },
		});
	}
	if (method !== "GET") return fail(failures.method());
	await gate(principal, bucket, branch, READ);
	const target = resolveBucket(bucket, branch);
	if (url.searchParams.has("location"))
		return xml(
			`<LocationConstraint xmlns="http://s3.amazonaws.com/doc/2006-03-01/">us-east-1</LocationConstraint>`,
		);
	if (url.searchParams.has("uploads"))
		return xml(
			`<ListMultipartUploadsResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Bucket>${escapeXml(bucket)}</Bucket>${[
				...uploads.entries(),
			]
				.filter(
					([, upload]) =>
						upload.datasetRid === target.datasetRid &&
						upload.userId === principal.userId,
				)
				.map(
					([id, upload]) =>
						`<Upload><Key>${escapeXml(upload.key)}</Key><UploadId>${id}</UploadId></Upload>`,
				)
				.join("")}<IsTruncated>false</IsTruncated></ListMultipartUploadsResult>`,
		);
	return listObjects(target, bucket, url);
};

const objectRoute = async (
	ctx: Ctx,
	bucket: string,
	key: string,
	principal: Principal,
) => {
	const { req, url, method } = ctx;
	const q = url.searchParams;
	const branch = q.get("branch") ?? "master";
	const uploadId = q.get("uploadId");

	if (method === "GET" || method === "HEAD") {
		await gate(principal, bucket, branch, READ);
		const target = resolveBucket(bucket, branch);
		const file = visibleFiles(target).find((item) => item.path === key);
		if (!file) return fail(failures.noKey());
		return getObject(file, key, req, method === "HEAD");
	}

	if (method === "PUT" && q.has("partNumber")) {
		await gate(principal, bucket, branch, WRITE);
		const target = resolveBucket(bucket, branch);
		const upload = requireUpload(uploadId, target, key);
		const number = Number(q.get("partNumber"));
		if (!Number.isInteger(number) || number < 1 || number > 10000)
			return fail(
				failures.invalidArgument(
					"Part number must be an integer between 1 and 10000, inclusive",
				),
			);
		const data = await readBody(req);
		upload.parts.set(number, data);
		return new Response(null, {
			headers: { etag: `"${md5Hex(data)}"`, "x-amz-request-id": randomUUID() },
		});
	}

	if (method === "PUT") {
		await gate(principal, bucket, branch, WRITE);
		const target = resolveWriteBucket(bucket, branch);
		const copySource = req.headers.get("x-amz-copy-source");
		if (copySource) return copyObject(copySource, target, key, branch, principal);
		const etag = writeObject(target, key, await readBody(req));
		return new Response(null, {
			headers: { etag: `"${etag}"`, "x-amz-request-id": randomUUID() },
		});
	}

	if (method === "DELETE" && uploadId) {
		await gate(principal, bucket, branch, WRITE);
		requireUpload(uploadId, resolveBucket(bucket, branch), key);
		uploads.delete(uploadId);
		return noContent();
	}

	if (method === "DELETE") {
		await gate(principal, bucket, branch, WRITE);
		deleteObject(resolveBucket(bucket, branch), key);
		return noContent();
	}

	if (method === "POST" && q.has("uploads")) {
		await gate(principal, bucket, branch, WRITE);
		const target = resolveWriteBucket(bucket, branch);
		const id = randomUUID().replace(/-/g, "");
		uploads.set(id, {
			datasetRid: target.datasetRid,
			branch,
			key,
			userId: principal.userId,
			parts: new Map(),
		});
		return xml(
			`<InitiateMultipartUploadResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Bucket>${escapeXml(bucket)}</Bucket><Key>${escapeXml(key)}</Key><UploadId>${id}</UploadId></InitiateMultipartUploadResult>`,
		);
	}

	if (method === "POST" && uploadId) {
		await gate(principal, bucket, branch, WRITE);
		const upload = requireUpload(uploadId, resolveBucket(bucket, branch), key);
		return completeUpload(
			uploadId,
			upload,
			decoder.decode(await readBody(req)),
			bucket,
		);
	}

	return fail(failures.method());
};

const listBuckets = async (principal: Principal) => {
	const readable = await readabilityFor(await accountOf(principal));
	return xml(
		`<ListAllMyBucketsResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Owner><ID>${escapeXml(principal.userId)}</ID><DisplayName>${escapeXml(principal.username)}</DisplayName></Owner><Buckets>${resources
			.filter((resource) => resource.type === "dataset" && readable(resource.rid))
			.map(
				(resource) =>
					`<Bucket><Name>${escapeXml(resource.rid)}</Name><CreationDate>${new Date(resource.createdAt).toISOString()}</CreationDate></Bucket>`,
			)
			.join("")}</Buckets></ListAllMyBucketsResult>`,
	);
};

const writes = new Set(["PUT", "POST", "DELETE"]);

export default {
	name: "io-s3",
	prefix,
	async handle(ctx: Ctx) {
		if (ctx.path !== prefix && !ctx.path.startsWith(`${prefix}/`))
			return undefined;
		const { req, url, method } = ctx;
		const tail = url.pathname.slice(prefix.length).replace(/^\/+/, "");
		try {
			const principal = await authorize(req, url);
			if (writes.has(method)) {
				const decision = consumeRateLimit(
					"pgWrite",
					`io-s3:${principal.userId}`,
				);
				if (!decision.allowed) return rateLimitResponse(decision);
			}
			if (tail === "_credentials") {
				const auth = await authenticate(req);
				if (
					method !== "POST" ||
					(auth.kind !== "session" && auth.kind !== "token")
				)
					return fail(failures.accessDenied());
				return Response.json(await issueS3Keys(auth.user));
			}
			if (!tail)
				return method === "GET"
					? await listBuckets(principal)
					: fail(failures.method());
			const slash = tail.indexOf("/");
			const bucket = decodeURIComponent(slash < 0 ? tail : tail.slice(0, slash));
			const key = slash < 0 ? "" : decodeURIComponent(tail.slice(slash + 1));
			if (!key) return await bucketRoute(ctx, bucket, principal);
			return await objectRoute(ctx, bucket, key, principal);
		} catch (error) {
			if (error instanceof S3Failure)
				return failureResponse(error.failure, `/${tail}`, method === "HEAD");
			throw error;
		}
	},
} satisfies Service;
