import { expect, test } from "bun:test";
import aiFde from "../services/ai-fde";

const call = async (method: string, path: string, value: unknown = {}, bytes?: string) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const req = new Request(url, { method, ...(bytes ? { body: bytes } : {}) });
	const response = await aiFde.handle({ req, url, path: url.pathname, method, body: async () => value });
	if (!response) throw new Error(`unhandled ${path}`);
	return { status: response.status, data: await response.json() };
};

test("report attachment metadata follows upload, trash and restore", async () => {
	const uploaded = await call("POST", "/attachments/upload/v2/ri.report.main.report.test?filename=receipt.txt&mediaType=text%2Fplain", {}, "receipt");
	const id = uploaded.data.attachmentRid as string;
	const meta = await call("GET", `/attachments/${id}/metadata`);
	expect(meta.status).toBe(200);
	expect(meta.data.filename).toBe("receipt.txt");
	expect(meta.data.sizeBytes).toBe(7);
	expect(meta.data.trashed).toBe(false);
	expect((await call("POST", `/attachments/${id}/trash`, { trashStatus: true })).data.trashed).toBe(true);
	expect((await call("GET", `/attachments/${id}/metadata`)).data.trashed).toBe(true);
	expect((await call("GET", `/attachments/${id}/exists`)).data).toBe(false);
	expect((await call("POST", `/attachments/${id}/trash`, { trashStatus: false })).data.trashed).toBe(false);
	expect((await call("GET", `/attachments/${id}/exists`)).data).toBe(true);
	const deleted = await call("DELETE", `/attachments/${id}`);
	expect(deleted.data).toEqual({ deleted: true, attachmentRid: id });
	expect((await call("GET", `/attachments/${id}/exists`)).data).toBe(false);
});
