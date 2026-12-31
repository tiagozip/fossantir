import { beforeAll, expect, test } from "bun:test";
import { kvGet, migrate } from "../db";
import { dispatch, loadServices } from "../router";

beforeAll(async () => { await loadServices(); });

const resource = "ri.compass.main.folder.proj-demo";
const call = async (path: string, method: string, input?: unknown) => {
	const url = new URL(`http://localhost/comments/api${path}`);
	const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: input === undefined ? undefined : JSON.stringify(input) });
	const result = await dispatch(req, url, url.pathname);
	expect(result).toBeDefined();
	return result as Response;
};

test("comment attachment uploads bytes and scopes downloads to their resource", async () => {
	await migrate();
	const content = Buffer.from("tiny attachment\n").toString("base64");
	const uploadPath = "/v2/{resourceId}/attachments".replace("{resourceId}", resource);
	const upload = await call(uploadPath, "POST", { fileName: "tiny.txt", mediaType: "text/plain", content });
	expect(upload.status).toBe(200);
	const { locator } = await upload.json();
	const full = `ri.comments.main.bucket.attachments/${resource}/${locator}`;
	const downloadPath = "/v2/{resourceId}/attachments/{attachmentLocator}".replace("{resourceId}", resource).replace("{attachmentLocator}", encodeURIComponent(full));
	const download = await call(downloadPath, "GET");
	expect(download.status).toBe(200);
	expect(await download.text()).toBe("tiny attachment\n");
	const direct = await call(`/v2/${resource}/attachments/${locator}`, "GET");
	expect(direct.status).toBe(200);
	expect(await direct.text()).toBe("tiny attachment\n");
	const second = await call(uploadPath, "POST", { fileName: "binary.bin", mediaType: "application/octet-stream", content: "AAH/" });
	const secondLocator = (await second.json()).locator;
	expect(secondLocator).not.toBe(locator);
	const secondDownload = await call(`/v2/${resource}/attachments/${secondLocator}`, "GET");
	expect([...new Uint8Array(await secondDownload.arrayBuffer())]).toEqual([0, 1, 255]);
	const stored = await kvGet<{ base64: string }>("blobster", `comment-attachment:${JSON.stringify([resource, locator])}`);
	expect(stored?.base64).toBe(content);
	expect(download.headers.get("content-type")).toBe("application/octet-stream");
	const reread = await call(downloadPath, "GET");
	expect(reread.status).toBe(200);
	expect(await reread.text()).toBe(Buffer.from(stored?.base64 ?? "", "base64").toString());
	const otherResource = "ri.compass.main.folder.datasets";
	expect((await call(`/v2/${otherResource}/attachments/${encodeURIComponent(full)}`, "GET")).status).toBe(404);
	expect((await call(`/v2/${otherResource}/attachments/${locator}`, "GET")).status).toBe(404);
	const isolated = await call(`/v2/${otherResource}/attachments`, "POST", {
		fileName: "other.txt", mediaType: "text/plain", content: Buffer.from("other resource").toString("base64"),
	});
	expect(isolated.status).toBe(200);
	const isolatedLocator = (await isolated.json()).locator;
	expect(await (await call(`/v2/${otherResource}/attachments/${isolatedLocator}`, "GET")).text()).toBe("other resource");
	expect((await call(`/v2/${resource}/attachments/${isolatedLocator}`, "GET")).status).toBe(404);
	expect((await call(`/v2/${resource}/attachments/${crypto.randomUUID()}`, "GET")).status).toBe(404);
	expect((await call(`/v2/${resource}/attachments`, "POST", { fileName: "x.txt", mediaType: "text/plain", content: "bad base64" })).status).toBe(400);
	expect((await call(uploadPath, "POST", { fileName: "x.txt", mediaType: "invalid", content })).status).toBe(400);
	const afterRejectedUpload = await call(downloadPath, "GET");
	expect(afterRejectedUpload.status).toBe(200);
	expect(await afterRejectedUpload.text()).toBe("tiny attachment\n");
	const empty = await call(uploadPath, "POST", { fileName: "empty.txt", mediaType: "text/plain", content: "" });
	expect(empty.status).toBe(200);
	const emptyLocator = (await empty.json()).locator;
	const emptyDownload = await call(`/v2/${resource}/attachments/${emptyLocator}`, "GET");
	expect(emptyDownload.status).toBe(200);
	expect((await emptyDownload.arrayBuffer()).byteLength).toBe(0);
	expect((await kvGet<{ base64: string }>("blobster", `comment-attachment:${JSON.stringify([resource, emptyLocator])}`))?.base64).toBe("");
});
