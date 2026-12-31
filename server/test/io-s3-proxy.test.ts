import { afterAll, beforeAll, expect, test } from "bun:test";
import { createHash, createHmac } from "node:crypto";
import { createUser } from "../lib/accounts";
import { branches, files, resources, transactions } from "../lib/store";
import s3, { issueS3Keys } from "../services/io-s3";
import { login, startServer } from "./auth-server";

const base = "http://localhost:6411/io/s3/api";
const suffix = crypto.randomUUID().slice(0, 8);
const datasetRid = `ri.foundry.main.dataset.s3-${suffix}`;
const bucket = `s3-bucket-${suffix}`;

const sha = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
const hmac = (key: string | Buffer, data: string) => createHmac("sha256", key).update(data).digest();
const enc = (value: string) =>
	encodeURIComponent(value).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

let keys = { accessKeyId: "", secretAccessKey: "" };

const sign = (
	method: string,
	path: string,
	query: Record<string, string> = {},
	body: Uint8Array | string = "",
	extra: Record<string, string> = {},
	secret = keys.secretAccessKey,
	date = new Date(),
) => {
	const amzDate = date.toISOString().replace(/[:-]|\.\d{3}/g, "");
	const day = amzDate.slice(0, 8);
	const bytes = typeof body === "string" ? new TextEncoder().encode(body) : body;
	const headers: Record<string, string> = {
		host: "localhost:6411",
		"x-amz-content-sha256": sha(bytes),
		"x-amz-date": amzDate,
		...extra,
	};
	const names = Object.keys(headers).sort();
	const canonicalQuery = Object.entries(query)
		.map(([k, v]) => [enc(k), enc(v)])
		.sort((a, b) => (a[0] < b[0] ? -1 : 1))
		.map(([k, v]) => `${k}=${v}`)
		.join("&");
	const uri = path.split("/").map(enc).join("/");
	const canonical = [
		method,
		`${new URL(base).pathname}/${uri}`,
		canonicalQuery,
		names.map((n) => `${n}:${headers[n]}\n`).join(""),
		names.join(";"),
		headers["x-amz-content-sha256"],
	].join("\n");
	const scope = `${day}/us-east-1/s3/aws4_request`;
	const toSign = `AWS4-HMAC-SHA256\n${amzDate}\n${scope}\n${sha(canonical)}`;
	const signingKey = hmac(hmac(hmac(hmac(`AWS4${secret}`, day), "us-east-1"), "s3"), "aws4_request");
	const signature = hmac(signingKey, toSign).toString("hex");
	const search = Object.entries(query)
		.map(([k, v]) => `${enc(k)}=${enc(v)}`)
		.join("&");
	return {
		url: new URL(`${base}/${uri}${search ? `?${search}` : ""}`),
		headers: {
			...headers,
			authorization: `AWS4-HMAC-SHA256 Credential=${keys.accessKeyId}/${scope}, SignedHeaders=${names.join(";")}, Signature=${signature}`,
		},
		bytes,
	};
};

const call = async (
	method: string,
	path: string,
	query: Record<string, string> = {},
	body: Uint8Array | string = "",
	extra: Record<string, string> = {},
) => {
	const signed = sign(method, path, query, body, extra);
	const hasBody = method === "PUT" || method === "POST";
	const response = await s3.handle({
		req: new Request(signed.url, {
			method,
			headers: signed.headers,
			body: hasBody ? signed.bytes : undefined,
		}),
		url: signed.url,
		path: decodeURIComponent(signed.url.pathname),
		method,
		body: async () => ({}),
	});
	if (!response) throw new Error("not handled");
	return response;
};

const tags = (xml: string, tag: string) =>
	[...xml.matchAll(new RegExp(`<${tag}>(.*?)</${tag}>`, "g"))].map((m) => m[1]);

beforeAll(async () => {
	const tester = await createUser({ username: `s3tester-${suffix}`, isAdmin: false });
	keys = await issueS3Keys(tester);
	const timestamp = new Date().toISOString();
	resources.push({
		rid: datasetRid,
		name: bucket,
		type: "dataset",
		parent: "ri.compass.main.folder.datasets",
		createdBy: "test",
		createdAt: timestamp,
		updatedAt: timestamp,
	});
	branches.push({
		id: "master",
		rid: `ri.foundry.main.branch.${crypto.randomUUID()}`,
		datasetRid,
		parentBranchId: null,
		createdAt: timestamp,
	});
});

afterAll(() => {
	for (let i = files.length - 1; i >= 0; i--) if (files[i].datasetRid === datasetRid) files.splice(i, 1);
	for (let i = transactions.length - 1; i >= 0; i--) if (transactions[i].datasetRid === datasetRid) transactions.splice(i, 1);
	for (let i = branches.length - 1; i >= 0; i--) if (branches[i].datasetRid === datasetRid) branches.splice(i, 1);
	const index = resources.findIndex((r) => r.rid === datasetRid);
	if (index >= 0) resources.splice(index, 1);
});

test("put then list with delimiter, prefix and pagination", async () => {
	for (const key of ["a/one.csv", "a/two.csv", "a/deep/three.csv", "b/four.csv", "root.txt", "sp ace/é.txt"]) {
		const put = await call("PUT", `${bucket}/${key}`, {}, `data of ${key}`);
		expect(put.status).toBe(200);
		expect(put.headers.get("etag")).toBe(`"${createHash("md5").update(`data of ${key}`).digest("hex")}"`);
	}
	const top = await (await call("GET", bucket, { "list-type": "2", delimiter: "/" })).text();
	expect(tags(top, "Key")).toEqual(["root.txt"]);
	expect(tags(top, "Prefix").slice(1)).toEqual(["a/", "b/", "sp ace/"]);
	const inner = await (await call("GET", bucket, { "list-type": "2", delimiter: "/", prefix: "a/" })).text();
	expect(tags(inner, "Key")).toEqual(["a/one.csv", "a/two.csv"]);
	expect(tags(inner, "Prefix").slice(1)).toEqual(["a/deep/"]);
	const first = await (await call("GET", bucket, { "list-type": "2", "max-keys": "2" })).text();
	expect(tags(first, "Key")).toEqual(["a/deep/three.csv", "a/one.csv"]);
	expect(tags(first, "IsTruncated")).toEqual(["true"]);
	const token = tags(first, "NextContinuationToken")[0];
	const second = await (await call("GET", bucket, { "list-type": "2", "max-keys": "10", "continuation-token": token })).text();
	expect(tags(second, "Key")).toEqual(["a/two.csv", "b/four.csv", "root.txt", "sp ace/é.txt"]);
	expect(tags(second, "IsTruncated")).toEqual(["false"]);
	const unicode = await call("GET", `${bucket}/sp ace/é.txt`);
	expect(await unicode.text()).toBe("data of sp ace/é.txt");
});

test("bucket resolves by dataset rid and writes land in committed transactions", async () => {
	const response = await call("GET", datasetRid, { "list-type": "2", prefix: "root" });
	expect(tags(await response.text(), "Key")).toEqual(["root.txt"]);
	const mine = transactions.filter((t) => t.datasetRid === datasetRid);
	expect(mine.length).toBeGreaterThan(0);
	expect(mine.every((t) => t.status === "COMMITTED" && t.closedAt)).toBe(true);
});

test("ranged get and head", async () => {
	await call("PUT", `${bucket}/range.bin`, {}, "0123456789");
	const slice = await call("GET", `${bucket}/range.bin`, {}, "", { range: "bytes=2-5" });
	expect(slice.status).toBe(206);
	expect(await slice.text()).toBe("2345");
	expect(slice.headers.get("content-range")).toBe("bytes 2-5/10");
	const suffix = await call("GET", `${bucket}/range.bin`, {}, "", { range: "bytes=-3" });
	expect(await suffix.text()).toBe("789");
	const open = await call("GET", `${bucket}/range.bin`, {}, "", { range: "bytes=7-" });
	expect(await open.text()).toBe("789");
	const bad = await call("GET", `${bucket}/range.bin`, {}, "", { range: "bytes=50-60" });
	expect(bad.status).toBe(416);
	expect(await bad.text()).toContain("InvalidRange");
	const head = await call("HEAD", `${bucket}/range.bin`);
	expect(head.status).toBe(200);
	expect(head.headers.get("content-length")).toBe("10");
	expect(await head.text()).toBe("");
});

test("multipart upload, abort and invalid parts", async () => {
	const created = await (await call("POST", `${bucket}/big.dat`, { uploads: "" })).text();
	const uploadId = tags(created, "UploadId")[0];
	expect(uploadId).toBeTruthy();
	const p1 = await call("PUT", `${bucket}/big.dat`, { partNumber: "1", uploadId }, "hello ");
	const p2 = await call("PUT", `${bucket}/big.dat`, { partNumber: "2", uploadId }, "world");
	const manifest = (parts: Array<[number, string]>) =>
		`<CompleteMultipartUpload>${parts.map(([n, e]) => `<Part><PartNumber>${n}</PartNumber><ETag>${e}</ETag></Part>`).join("")}</CompleteMultipartUpload>`;
	const wrong = await call("POST", `${bucket}/big.dat`, { uploadId }, manifest([[1, '"deadbeef"']]));
	expect(wrong.status).toBe(400);
	expect(await wrong.text()).toContain("InvalidPart");
	const done = await call(
		"POST",
		`${bucket}/big.dat`,
		{ uploadId },
		manifest([
			[1, p1.headers.get("etag") as string],
			[2, p2.headers.get("etag") as string],
		]),
	);
	expect(done.status).toBe(200);
	expect(tags(await done.text(), "Key")).toEqual(["big.dat"]);
	expect(await (await call("GET", `${bucket}/big.dat`)).text()).toBe("hello world");
	const gone = await call("POST", `${bucket}/big.dat`, { uploadId }, manifest([[1, ""]]));
	expect(gone.status).toBe(404);

	const second = tags(await (await call("POST", `${bucket}/aborted.dat`, { uploads: "" })).text(), "UploadId")[0];
	await call("PUT", `${bucket}/aborted.dat`, { partNumber: "1", uploadId: second }, "x");
	expect((await call("DELETE", `${bucket}/aborted.dat`, { uploadId: second })).status).toBe(204);
	const after = await call("PUT", `${bucket}/aborted.dat`, { partNumber: "1", uploadId: second }, "x");
	expect(after.status).toBe(404);
	expect((await call("GET", `${bucket}/aborted.dat`)).status).toBe(404);
});

test("copy, delete, batch delete and missing keys", async () => {
	await call("PUT", `${bucket}/src.txt`, {}, "copy me");
	const copied = await call("PUT", `${bucket}/dst.txt`, {}, "", { "x-amz-copy-source": `/${bucket}/src.txt` });
	expect(copied.status).toBe(200);
	expect(await copied.text()).toContain("CopyObjectResult");
	expect(await (await call("GET", `${bucket}/dst.txt`)).text()).toBe("copy me");
	const missing = await call("PUT", `${bucket}/x.txt`, {}, "", { "x-amz-copy-source": `/${bucket}/nope.txt` });
	expect(missing.status).toBe(404);
	expect(await missing.text()).toContain("NoSuchKey");

	expect((await call("DELETE", `${bucket}/src.txt`)).status).toBe(204);
	const gone = await call("GET", `${bucket}/src.txt`);
	expect(gone.status).toBe(404);
	expect(await gone.text()).toContain("<Code>NoSuchKey</Code>");
	expect((await call("HEAD", `${bucket}/src.txt`)).status).toBe(404);

	const batch = await call(
		"POST",
		bucket,
		{ delete: "" },
		"<Delete><Object><Key>dst.txt</Key></Object><Object><Key>range.bin</Key></Object><Object><Key>never.txt</Key></Object></Delete>",
	);
	expect(batch.status).toBe(200);
	expect(tags(await batch.text(), "Key")).toEqual(["dst.txt", "range.bin", "never.txt"]);
	expect((await call("GET", `${bucket}/dst.txt`)).status).toBe(404);
	expect((await call("GET", `${bucket}/range.bin`)).status).toBe(404);
	const listing = await (await call("GET", bucket, { "list-type": "2", prefix: "dst" })).text();
	expect(tags(listing, "KeyCount")).toEqual(["0"]);
});

test("branches isolate objects and unknown buckets return NoSuchBucket", async () => {
	await call("PUT", `${bucket}/feature.txt`, { branch: "dev" }, "on dev");
	expect((await call("GET", `${bucket}/feature.txt`, { branch: "dev" })).status).toBe(200);
	expect((await call("GET", `${bucket}/feature.txt`)).status).toBe(404);
	const missing = await call("GET", "no-such-bucket", { "list-type": "2" });
	expect(missing.status).toBe(404);
	expect(await missing.text()).toContain("<Code>NoSuchBucket</Code>");
	const unknownBranch = await call("GET", `${bucket}/feature.txt`, { branch: "ghost" });
	expect(unknownBranch.status).toBe(404);
});

test("bad signatures, unknown keys, skew and missing auth return 403", async () => {
	const tampered = sign("GET", `${bucket}/root.txt`, {}, "", {}, "wrong-secret");
	const bad = await s3.handle({
		req: new Request(tampered.url, { headers: tampered.headers }),
		url: tampered.url,
		path: decodeURIComponent(tampered.url.pathname),
		method: "GET",
		body: async () => ({}),
	});
	expect(bad?.status).toBe(403);
	expect(await bad?.text()).toContain("<Code>SignatureDoesNotMatch</Code>");

	const good = sign("GET", `${bucket}/root.txt`);
	const unknown = await s3.handle({
		req: new Request(good.url, {
			headers: { ...good.headers, authorization: good.headers.authorization.replace(keys.accessKeyId, "FSAKNOSUCHKEY00000") },
		}),
		url: good.url,
		path: decodeURIComponent(good.url.pathname),
		method: "GET",
		body: async () => ({}),
	});
	expect(unknown?.status).toBe(403);
	expect(await unknown?.text()).toContain("InvalidAccessKeyId");

	const old = sign("GET", `${bucket}/root.txt`, {}, "", {}, keys.secretAccessKey, new Date(Date.now() - 3600_000));
	const skewed = await s3.handle({
		req: new Request(old.url, { headers: old.headers }),
		url: old.url,
		path: decodeURIComponent(old.url.pathname),
		method: "GET",
		body: async () => ({}),
	});
	expect(skewed?.status).toBe(403);
	expect(await skewed?.text()).toContain("RequestTimeTooSkewed");

	const anonymousUrl = new URL(`${base}/${bucket}/root.txt`);
	const anonymous = await s3.handle({
		req: new Request(anonymousUrl),
		url: anonymousUrl,
		path: decodeURIComponent(anonymousUrl.pathname),
		method: "GET",
		body: async () => ({}),
	});
	expect(anonymous?.status).toBe(403);
	expect(await anonymous?.text()).toContain("<Code>AccessDenied</Code>");

	const tamperedBody = sign("PUT", `${bucket}/evil.txt`, {}, "original");
	const mismatch = await s3.handle({
		req: new Request(tamperedBody.url, { method: "PUT", headers: tamperedBody.headers, body: "changed!" }),
		url: tamperedBody.url,
		path: decodeURIComponent(tamperedBody.url.pathname),
		method: "PUT",
		body: async () => ({}),
	});
	expect(mismatch?.status).toBe(400);
	expect((await call("GET", `${bucket}/evil.txt`)).status).toBe(404);
});

let server: Awaited<ReturnType<typeof startServer>>;

beforeAll(async () => {
	server = await startServer(`fossantir_test_io_s3_${suffix}`, {
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "s3 test password",
	});
}, 180_000);

afterAll(() => server.stop());

test("bearer tokens reach the api through the running server and can mint access keys", async () => {
	const session = await login(server.origin, "admin", "s3 test password");
	const auth = { authorization: `Bearer ${session.jwt}` };
	const anonymous = await fetch(`${server.origin}/io/s3/api/`);
	expect(anonymous.status).toBe(401);
	const list = await fetch(`${server.origin}/io/s3/api/`, { headers: auth });
	expect(list.status).toBe(200);
	expect(await list.text()).toContain("ListAllMyBucketsResult");
	const minted = await fetch(`${server.origin}/io/s3/api/_credentials`, { method: "POST", headers: auth });
	const issued = await minted.json();
	expect(issued.accessKeyId).toMatch(/^FSAK[0-9A-F]{16}$/);
	expect(issued.secretAccessKey).toHaveLength(40);
	const again = await (await fetch(`${server.origin}/io/s3/api/_credentials`, { method: "POST", headers: auth })).json();
	expect(again).toEqual(issued);
	const missing = await fetch(`${server.origin}/io/s3/api/no-such/key.txt`, { headers: auth });
	expect(missing.status).toBe(404);
	expect(await missing.text()).toContain("NoSuchBucket");
});
