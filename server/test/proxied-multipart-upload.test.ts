import { beforeAll, expect, test } from "bun:test";
import { migrate, pg } from "../db";
import { createCipheriv, createHash, randomBytes } from "node:crypto";
import mio, { mediaItems, mediaSets } from "../services/mio";
import { dispatch, loadServices } from "../router";

let token = "";
const raw = async (method: string, path: string, payload?: BodyInit, json = false) => {
	const url = new URL(path, "http://localhost");
	const response = await dispatch(new Request(url, { method, headers: { UploadToken: token, ...(json ? { "content-type": "application/json" } : {}) }, body: payload }), url, url.pathname);
	expect(response).toBeDefined();
	return response as Response;
};

const mioCall = async (method: string, path: string, payload: unknown = {}) => {
	const url = new URL(`/mio/api${path}`, "http://localhost");
	const response = await mio.handle({ path: url.pathname, method, url, req: new Request(url, { method }), body: async () => payload });
	expect(response?.status).toBe(200);
	return response?.json();
};

let setRid = "";
beforeAll(async () => {
	await migrate();
	await loadServices();
	const created = await mioCall("POST", "/media-set", { name: "proxied upload test", parentRid: "ri.compass.main.folder.proj-demo", mediaSchema: { type: "untyped", untyped: {} }, transactionPolicy: { type: "nonTransactional", nonTransactional: {} } });
	setRid = created.mediaSetRid ?? created.rid;
	const started = await mioCall("POST", `/media-set/${setRid}/initiate-proxied-multipart-upload?mediaItemPath=docs/hello.txt`);
	token = started.uploadToken;
});

test("proxied multipart upload stores ordered parts and completes atomically", async () => {
	const second = await raw("PUT", "/mio/api/uploads/proxied/parts/2", "world");
	const secondEtag = (await second.json()).etag;
	const first = await raw("PUT", "/mio/api/uploads/proxied/parts/1", "hello ");
	const firstEtag = (await first.json()).etag;
	expect(firstEtag).toBe(createHash("sha256").update("hello ").digest("hex"));
	expect(secondEtag).toBe(createHash("sha256").update("world").digest("hex"));
	const staged = await pg`select part_id, etag, bytes from proxied_upload_parts where upload_token = ${token} order by part_id`;
	expect(staged.map((row) => [row.part_id, row.etag, Buffer.from(row.bytes).toString()])).toEqual([
		[1, firstEtag, "hello "],
		[2, secondEtag, "world"],
	]);
	const complete = await raw("POST", "/mio/api/uploads/proxied/complete", JSON.stringify({ parts: { 1: firstEtag, 2: secondEtag } }), true);
	expect(first.status).toBe(200);
	expect(second.status).toBe(200);
	expect(complete.status).toBe(204);
	const stored = await pg`select bytes from proxied_uploads where upload_token = ${token}`;
	expect(Buffer.from(stored[0].bytes).toString()).toBe("hello world");
	expect((await raw("PUT", "/mio/api/uploads/proxied/parts/not-a-number", "bad")).status).toBe(400);
	expect((await raw("PUT", "/mio/api/uploads/proxied/parts/2147483648", "bad")).status).toBe(400);
	expect(await pg`select * from proxied_upload_parts where upload_token = ${token}`).toHaveLength(0);
	expect((await raw("POST", "/mio/api/uploads/proxied/complete", JSON.stringify({ parts: { 1: firstEtag } }), true)).status).toBe(409);
	const key = randomBytes(32);
	const iv = randomBytes(16);
	const cipher = createCipheriv("aes-256-ctr", key, iv);
	const upload = (await mioCall("POST", `/media-set/${setRid}/initiate-proxied-multipart-upload?mediaItemPath=docs/secret.txt`)).uploadToken;
	token = upload;
	const encrypted = cipher.update("secret text");
	const part = await raw("PUT", "/mio/api/uploads/proxied/parts/1", encrypted);
	const etag = (await part.json()).etag;
	expect((await raw("POST", "/mio/api/uploads/proxied/complete", JSON.stringify({ parts: { 1: etag } }), true)).status).toBe(204);
	const confirmed = await mioCall("POST", `/media-set/${setRid}/confirm-media-item-upload/${upload}`, { algorithm: "AES/CTR/NoPadding", encodedKey: key.toString("base64"), iv: iv.toString("base64") });
	expect(new TextDecoder().decode(mediaItems.get(setRid)?.get(confirmed.mediaItemRid)?.bytes)).toBe("secret text");
	expect(mediaSets.has(setRid)).toBe(true);
	expect(await pg`select * from proxied_uploads where upload_token = ${upload}`).toHaveLength(0);
});

test("proxied completion rejects stale etags and serializes duplicate completions", async () => {
	token = (await mioCall("POST", `/media-set/${setRid}/initiate-proxied-multipart-upload?mediaItemPath=race.txt`)).uploadToken;
	const initial = await raw("PUT", "/mio/api/uploads/proxied/parts/1", "old");
	const initialEtag = (await initial.json()).etag;
	const replacement = await raw("PUT", "/mio/api/uploads/proxied/parts/1", "new");
	const replacementEtag = (await replacement.json()).etag;
	expect(initialEtag).not.toBe(replacementEtag);
	const stale = await raw("POST", "/mio/api/uploads/proxied/complete", JSON.stringify({ parts: { 1: initialEtag } }), true);
	expect(stale.status).toBe(409);
	const missing = await raw("POST", "/mio/api/uploads/proxied/complete", JSON.stringify({ parts: { 1: replacementEtag, 2: replacementEtag } }), true);
	expect(missing.status).toBe(404);
	expect((await missing.json()).errorName).toBe("MediaSetService:PartNotFound");
	const retained = await pg`select bytes from proxied_upload_parts where upload_token = ${token}`;
	expect(retained).toHaveLength(1);
	expect(Buffer.from(retained[0].bytes).toString()).toBe("new");
	const pending = await pg`select etag, bytes from proxied_uploads where upload_token = ${token}`;
	expect(pending[0].etag).toBeNull();
	expect(pending[0].bytes).toBeNull();
	const completions = await Promise.all([
		raw("POST", "/mio/api/uploads/proxied/complete", JSON.stringify({ parts: { 1: replacementEtag } }), true),
		raw("POST", "/mio/api/uploads/proxied/complete", JSON.stringify({ parts: { 1: replacementEtag } }), true),
	]);
	expect(completions.map((response) => response.status).sort()).toEqual([204, 409]);
	const completed = await pg`select bytes from proxied_uploads where upload_token = ${token}`;
	expect(Buffer.from(completed[0].bytes).toString()).toBe("new");
	expect(await pg`select * from proxied_upload_parts where upload_token = ${token}`).toHaveLength(0);
});
