import { expect, test } from "bun:test";
import { fallbackUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

await loadServices();
const call = async (method: string, path: string, body?: BodyInit) => {
	const url = new URL(`http://localhost/blobster/api${path}`);
	const response = await dispatch(new Request(url, { method, body }), url, url.pathname);
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};

test("attachments retain bytes, metadata and their assigned parent", async () => {
	expect((await call("POST", "/attachments/upload?filename=%20", "sample")).status).toBe(400);
	const upload = await call("POST", "/attachments/upload?filename=example.txt&contentType=text%2Fplain", "sample");
	expect(upload.status).toBe(200);
	const { attachmentRid } = await upload.json();
	expect(attachmentRid).toStartWith("ri.blobster.main.attachment.");
	const secondUpload = await call("POST", "/attachments/upload?filename=other.bin", new Uint8Array([0, 255, 1]));
	const secondRid = (await secondUpload.json()).attachmentRid;
	expect(secondRid).not.toBe(attachmentRid);
	const stranger = { ...fallbackUser, id: crypto.randomUUID(), isAdmin: false };
	await userContext.run(stranger, async () => {
		expect((await call("GET", `/attachments/${attachmentRid}`)).status).toBe(404);
		const metadata = await call("POST", "/attachments/bulk-metadata", JSON.stringify({ attachments: [attachmentRid] }));
		expect(await metadata.json()).toEqual({ metadata: {} });
	});
	expect(new Uint8Array(await (await call("GET", `/attachments/${secondRid}`)).arrayBuffer())).toEqual(new Uint8Array([0, 255, 1]));
	const file = await call("GET", `/attachments/${attachmentRid}`);
	expect(file.status).toBe(200);
	expect(file.headers.get("content-disposition")).toBe("attachment");
	expect(await file.text()).toBe("sample");
	const parentRid = "ri.compass.main.folder.home";
	const attachments = [attachmentRid];
	expect((await call("POST", "/attachments/bulk-metadata", JSON.stringify({ attachments: [attachmentRid, ""] }))).status).toBe(400);
	expect((await call("POST", "/attachments/bulk-parent", JSON.stringify({ attachments: [secondRid, " "], parentRid }))).status).toBe(400);
	const invalid = await call("POST", "/attachments/bulk-parent", JSON.stringify({ attachments: [secondRid, "missing"], parentRid }));
	expect(invalid.status).toBe(404);
	expect((await call("POST", "/attachments/bulk-parent", JSON.stringify({ attachments, parentRid }))).status).toBe(204);
	expect((await call("POST", "/attachments/bulk-parent", JSON.stringify({ attachments, parentRid }))).status).toBe(204);
	const response = await call("POST", "/attachments/bulk-metadata", JSON.stringify({ attachments: [...attachments, "missing"] }));
	expect(response.status).toBe(200);
	expect(await response.json()).toEqual({ metadata: { [attachmentRid]: { filename: "example.txt", mimeType: "text/plain", size: 6, parentRids: [parentRid] } } });
	const unparented = await call("POST", "/attachments/bulk-metadata", JSON.stringify({ attachments: [secondRid] }));
	expect(await unparented.json()).toEqual({ metadata: { [secondRid]: { filename: "other.bin", mimeType: "application/octet-stream", size: 3, parentRids: [] } } });
	const assigned = await call("POST", "/attachments/bulk-parent", JSON.stringify({ attachments: [attachmentRid, secondRid], parentRid }));
	expect(assigned.status).toBe(204);
	const batch = await call("POST", "/attachments/bulk-metadata", JSON.stringify({ attachments: [attachmentRid, secondRid] }));
	expect(await batch.json()).toEqual({ metadata: {
		[attachmentRid]: { filename: "example.txt", mimeType: "text/plain", size: 6, parentRids: [parentRid] },
		[secondRid]: { filename: "other.bin", mimeType: "application/octet-stream", size: 3, parentRids: [parentRid] },
	} });
	expect((await call("GET", "/attachments/missing")).status).toBe(404);
});
