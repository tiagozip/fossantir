import { expect, test } from "bun:test";
import { pg } from "../db";
import { decodeRaster, encodePng } from "../lib/raster";
import mio from "../services/mio";
import type { Ctx } from "../router";

const call = async (method: string, path: string, payload?: unknown, binary = false) => {
	const url = new URL(`http://localhost${path}`);
	const data = payload === undefined ? undefined : payload instanceof Uint8Array ? payload : binary ? String(payload) : JSON.stringify(payload);
	const req = new Request(url, { method, body: data, headers: { "content-type": binary ? "text/plain" : "application/json" } });
	const response = await mio.handle({ req, url, path: url.pathname, method, body: async () => payload ?? {} } as Ctx);
	expect(response).toBeDefined();
	const text = await response?.text();
	return { status: response?.status, value: text ? JSON.parse(text) : null };
};

test("upload workflows, registration and validation derive results from state", async () => {
	const rid = (await call("POST", "/mio/api/media-set", { name: "upload operations", parentRid: "ri.compass.main.folder.root", mediaSchema: { type: "untyped", untyped: {} } })).value.mediaSetRid;
	const base = `/mio/api/media-set/${rid}`;
	const invoke = (method: string, suffix: string, body?: unknown, binary = false) => call(method, base + suffix, body, binary);
	const first = await invoke("POST", "/initiate-media-item-upload?mediaItemPath=initiated.txt");
	expect(first.value.uploadToken).toBeString();
	const committed = await invoke("PUT", `/commit/${first.value.uploadToken}?mediaItemRid=ri.mio.main.media-item.explicit`, "initiated bytes", true);
	expect((await invoke("POST", `/confirm-media-item-upload/${first.value.uploadToken}`, { algorithm: "none" })).value.mediaItemRid).toBe(committed.value.mediaItemRid);
	expect((await invoke("GET", "/items-by-path/initiated.txt/rid")).value).toBe(committed.value.mediaItemRid);
	const tx = (await invoke("POST", "/transactions")).value.transactionId;
	const second = await invoke("POST", `/initiate-media-item-upload?mediaItemPath=staged.txt&transactionId=${tx}`);
	await invoke("PUT", `/commit/${second.value.uploadToken}`, "staged", true);
	expect((await invoke("POST", "/paging", {})).value.values.some((item: { path: string }) => item.path === "staged.txt")).toBe(false);
	await invoke("POST", `/transactions/${tx}/commit`);
	expect((await invoke("POST", "/paging", {})).value.values.some((item: { path: string }) => item.path === "staged.txt")).toBe(true);
	const temporary = await call("PUT", "/mio/api/media-set/upload-temporary-media-item?mediaItemPath=temp.txt", "temporary", true);
	const registered = await invoke("POST", "/register-media-item", { physicalItemName: temporary.value.mediaItemRid, mediaItemPath: "registered.txt" });
	expect(registered.value.mediaType).toBe("text/plain");
	expect((await invoke("GET", "/items-by-path/registered.txt/rid")).value).toBe(registered.value.mediaItemRid);
	const valid = await call("POST", `/mio/api/media-set/${rid}/validate-transformations`, { transformations: [{ imageToText: {} }] });
	expect(valid.value.type).toBe("valid");
	const invalid = await call("POST", `/mio/api/media-set/${rid}/validate-transformations-result`, { transformations: [{ imaginary: {} }] });
	expect(invalid.value.type).toBe("invalid");
	expect((await call("POST", `/mio/api/media-set/${rid}/validate-transformations`, { transformations: [{ imaginary: {} }] })).value.type).toBe("invalid");
	expect((await call("POST", `/mio/api/media-set/${rid}/validate-transformations-result`, { transformations: [{ image: {} }] })).value.valid.outputMimeType).toBe("image/png");
	const hint = await invoke("POST", `/items/${committed.value.mediaItemRid}/transformation-hint-v2`, { imageToText: {} });
	expect(hint.value.type).toBe("failed");
	const tracked = await invoke("POST", `/items/${committed.value.mediaItemRid}/tracked-transform`, { imageToText: {} });
	expect(tracked.value.type).toBe("failed");
	const row = await pg`select value from kv where namespace = 'mio-uploads' and key = ${second.value.uploadToken}`;
	expect(row).toHaveLength(1);
	const registrationTx = (await invoke("POST", "/transactions")).value.transactionId;
	const pending = await invoke("POST", `/register-media-item?transactionId=${registrationTx}`, { physicalItemName: temporary.value.mediaItemRid, mediaItemPath: "pending.txt" });
	expect((await invoke("GET", "/items-by-path/pending.txt/rid")).status).toBe(404);
	await invoke("POST", `/transactions/${registrationTx}/abort`);
	expect((await invoke("GET", `/items/${pending.value.mediaItemRid}/metadata`)).status).toBe(404);
	const saved = await pg`select value from kv where namespace = 'mio-transactions' and key = ${registrationTx}`;
	expect(saved[0].value.status).toBe("ABORTED");
	expect(saved[0].value.pending).toEqual([]);
});

test("image hints, tracked transforms, copies and signed results execute raster operations", async () => {
	const created = await call("POST", "/mio/api/media-set/create-media-set-in-service-project", { name: "image transformations", projectRid: "ri.compass.main.folder.root", staging: true, mediaSchema: { type: "imagery", imagery: {} } });
	expect(created.status).toBe(200);
	const rid = created.value.mediaSetRid;
	const base = `/mio/api/media-set/${rid}`;
	expect((await call("GET", `${base}/is-staging`)).value).toBe(true);
	const initial = (await call("GET", `${base}/view-metadata`)).value;
	expect(initial.view.mediaSetRid).toBe(rid);
	expect((await call("GET", `${base}/pinned-view?viewPointer=master`)).value.viewRid).toBe(initial.viewRid);
	const source = encodePng(Uint8Array.from([255, 0, 0, 255, 0, 255, 0, 255]), 2, 1);
	const uploaded = await call("PUT", `${base}/items/atomic?mediaItemPath=source.png`, source, true);
	const id = uploaded.value.mediaItemRid;
	const transformation = { type: "image", image: { operations: [{ type: "resize", resize: { width: 1, height: 1 } }] } };
	const hinted = await call("POST", `${base}/items/${id}/transformation-hint`, { transformation });
	expect(hinted.value.type).toBe("successful");
	expect(hinted.value.successful.sizeBytes).toBeGreaterThan(0);
	const v2 = await call("POST", `${base}/items/${id}/transformation-hint-v2`, { transformation });
	expect(v2.value.successful.outputMimeType).toBe("image/png");
	const tracked = await call("POST", `${base}/items/${id}/tracked-transform`, { transformation });
	expect(tracked.value.type).toBe("successful");
	const signed = await call("POST", `${base}/items/${id}/signed-url/transformation-result`, { transformation });
	const url = new URL(signed.value.url);
	const result = await mio.handle({ req: new Request(url), url, path: url.pathname, method: "GET", body: async () => ({}) });
	expect(result?.status).toBe(200);
	const image = decodeRaster(new Uint8Array(await result?.arrayBuffer()));
	expect(image?.width).toBe(1);
	expect(image?.height).toBe(1);
	const batch = await call("POST", `${base}/items/${id}/signed-url/transformation-results`, [{ transformation }]);
	expect(batch.value.results).toHaveLength(1);
	const copy = await call("POST", "/mio/api/media-set/fast-copy-transformed-item", { originMediaSetRid: rid, originMediaItemRid: id, destinationMediaSetRid: rid, destinationMediaItemPath: "copy.png", transformation });
	const info = await call("GET", `${base}/items/${copy.value.mediaItemRid}/metadata`);
	expect(info.value.imagery.dimensions).toEqual({ width: 1, height: 1 });
	const token = (await call("GET", `${base}/write-token`)).value;
	expect((await call("GET", `${base}/items/${id}/write-access?writeToken=${token}`)).value).toBe(true);
	expect((await call("GET", `${base}/items/${id}/write-access?writeToken=invalid`)).value).toBe(false);
});

test("proxied multipart uploads validate parts and decrypt the client AES-CTR stream", async () => {
	const rid = (await call("POST", "/mio/api/media-set", { name: "multipart", parentRid: "ri.compass.main.folder.root", mediaSchema: { type: "untyped", untyped: {} } })).value.mediaSetRid;
	const base = `/mio/api/media-set/${rid}`;
	const upload = (await call("POST", `${base}/initiate-proxied-multipart-upload?mediaItemPath=encrypted.txt`)).value;
	const keyBytes = crypto.getRandomValues(new Uint8Array(32));
	const iv = crypto.getRandomValues(new Uint8Array(16));
	const key = await crypto.subtle.importKey("raw", keyBytes, "AES-CTR", false, ["encrypt"]);
	const encrypted = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-CTR", counter: iv, length: 64 }, key, new TextEncoder().encode("multipart bytes")));
	const send = async (method: string, suffix: string, bytes?: Uint8Array, payload?: unknown) => {
		const url = new URL(`http://localhost/mio/api/uploads/proxied${suffix}`);
		return mio.handle({ req: new Request(url, { method, headers: { UploadToken: upload.uploadToken }, body: bytes }), url, path: url.pathname, method, body: async () => payload ?? {} });
	};
	const part = await send("PUT", "/parts/1", encrypted);
	expect(part?.status).toBe(200);
	const etag = (await part?.json())?.etag;
	expect((await send("POST", "/complete", undefined, { parts: { "1": "wrong" } }))?.status).toBe(400);
	expect((await send("POST", "/complete", undefined, { parts: { "1": etag } }))?.status).toBe(204);
	const confirmed = await call("POST", `${base}/confirm-media-item-upload/${upload.uploadToken}`, { algorithm: "AES/CTR/NoPadding", encodedKey: Buffer.from(keyBytes).toString("base64"), iv: Buffer.from(iv).toString("base64") });
	expect(confirmed.value.mediaItemRid).toBe(upload.mediaItemRid);
	const url = new URL(`http://localhost${base}/items/${confirmed.value.mediaItemRid}`);
	const result = await mio.handle({ req: new Request(url), url, path: url.pathname, method: "GET", body: async () => ({}) });
	expect(await result?.text()).toBe("multipart bytes");
	expect((await call("POST", `${base}/confirm-media-item-upload/${upload.uploadToken}`, {})).status).toBe(404);
});

test("streaming items persist segments and thumbnails behind signed URLs", async () => {
	const rid = (await call("POST", "/mio/api/media-set", { name: "streaming", parentRid: "ri.compass.main.folder.root", mediaSchema: { type: "streamingVideo", streamingVideo: {} } })).value.mediaSetRid;
	const item = await call("POST", `/mio/api/media-set/${rid}/streaming-items`, { mediaItemPath: "live/index.m3u8", mimeType: "video/mp2t" });
	const id = item.value.mediaItemRid;
	for (const [kind, value, writePath, readPath] of [
		["segmentIds", "seg-1", `/mio/api/media-set/${rid}/streaming-segment-write-signed-urls`, `/mio/api/media-set/${rid}/streaming-segment-read-signed-urls`],
		["thumbnailIds", "thumb-1", `/mio/api/media-set/${rid}/streaming-thumbnail-write-signed-urls`, `/mio/api/media-set/${rid}/streaming-thumbnail-read-signed-urls`],
	] as const) {
		expect((await call("POST", readPath, { mediaItemRid: id, [kind]: [value] })).status).toBe(404);
		const write = await call("POST", writePath, { mediaItemRid: id, [kind]: [value] });
		expect(write.status).toBe(200);
		const writeUrl = new URL(write.value.urls[value]);
		const stored = await mio.handle({ req: new Request(writeUrl, { method: "PUT", body: value }), url: writeUrl, path: writeUrl.pathname, method: "PUT", body: async () => ({}) });
		expect(stored?.status).toBe(204);
		const read = await call("POST", readPath, { mediaItemRid: id, [kind]: [value] });
		expect(read.status).toBe(200);
		const readUrl = new URL(read.value.urls[value]);
		const fetched = await mio.handle({ req: new Request(readUrl), url: readUrl, path: readUrl.pathname, method: "GET", body: async () => ({}) });
		expect(await fetched?.text()).toBe(value);
	}
	const manifest = await pg`select value from kv where namespace = 'mio-streaming' and key = ${`${rid}/${id}`}`;
	expect(manifest[0].value.segments["seg-1"]).toBeDefined();
	expect(manifest[0].value.thumbnails["thumb-1"]).toBeDefined();
});
