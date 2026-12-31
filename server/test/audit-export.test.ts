import { expect, test } from "bun:test";
import auditExport from "../services/audit-export";

const call = async (path: string, method = "GET", data?: unknown) => {
	const url = new URL(`http://localhost/audit-export/api${path}`);
	const ctx = {
		url,
		path: url.pathname,
		method,
		req: new Request(url, { method }),
		body: async () => data,
	};
	return await auditExport.handle(ctx);
};

test("returns empty values on base path", async () => {
	const res = await call("");
	expect(res?.status).toBe(200);
	expect(await res?.json()).toEqual({ values: [], nextPageToken: null });
});

test("returns empty values on base path with trailing slash", async () => {
	const res = await call("/");
	expect(res?.status).toBe(200);
	expect(await res?.json()).toEqual({ values: [], nextPageToken: null });
});

test("returns 404 with specific shape for other paths", async () => {
	const res = await call("/foo");
	expect(res?.status).toBe(404);
	expect(await res?.json()).toEqual({
		errorCode: "NOT_FOUND",
		errorName: "AuditExportService:ExportNotFound",
		errorInstanceId: expect.any(String),
		parameters: {},
	});
});

test("returns 404 for POST requests to base path", async () => {
	const res = await call("", "POST", {});
	expect(res?.status).toBe(404);
	expect(await res?.json()).toEqual({
		errorCode: "NOT_FOUND",
		errorName: "AuditExportService:ExportNotFound",
		errorInstanceId: expect.any(String),
		parameters: {},
	});
});
