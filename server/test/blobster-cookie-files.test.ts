import { expect, test } from "bun:test";
import { blobsterCookieFiles, putBlob } from "../services/blobster";

const download = async (rid: string, inline = false) => {
	const url = new URL(`http://localhost/ai-fde/api/salt/${rid}?inline=${inline}`);
	const response = await blobsterCookieFiles.handle({ req: new Request(url), url, path: url.pathname, method: "GET", body: async () => ({}) });
	if (!response) throw new Error("unhandled download");
	return response;
};

test("cookie download reads persisted blob bytes and sets disposition", async () => {
	const rid = `ri.blobster.main.blob.${crypto.randomUUID()}`;
	await putBlob(rid, new TextEncoder().encode("tiny blob"), "text/plain");
	const result = await download(rid);
	expect(result.status).toBe(200);
	expect(await result.text()).toBe("tiny blob");
	expect(result.headers.get("content-disposition")).toStartWith("attachment;");
	await putBlob(rid, new Uint8Array([0, 1, 2]), "application/octet-stream");
	const updated = await download(rid, true);
	expect(new Uint8Array(await updated.arrayBuffer())).toEqual(new Uint8Array([0, 1, 2]));
	expect(updated.headers.get("content-disposition")).toStartWith("inline;");
	expect((await download("unknown")).status).toBe(404);
});
