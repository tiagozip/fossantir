import { beforeAll, describe, expect, test } from "bun:test";
import { migrate } from "../db";
import resourceRenderer from "./resource-renderer";
import type { Ctx } from "../router";

beforeAll(async () => {
	await migrate();
});

const handle = async (method: string, path: string, body?: any) => {
    const ctx = {
        method,
        path,
        body: async () => body,
    } as unknown as Ctx;
    const res = await resourceRenderer.handle(ctx);
    return res as Response;
};

describe("resource-renderer service", () => {
    test("handles v2 report render flow", async () => {
        const rid = "ri.report.main.report.test-report";
        const v2RenderRes = await handle("POST", `/resource-renderer/api/v2/report/${rid}`, { title: "Test Report" });
        expect(v2RenderRes.status).toBe(200);
        const v2RenderBody = await v2RenderRes.json();
        expect(v2RenderBody.type).toBe("renderStarted");
        expect(v2RenderBody.renderStarted.previewRid).toContain("ri.resource-renderer.main.preview.");
        
        const previewRid = v2RenderBody.renderStarted.previewRid;
        
        const statusRes = await handle("GET", `/resource-renderer/api/${previewRid}/status`);
        expect(statusRes.status).toBe(200);
        expect(await statusRes.json()).toEqual({ status: "SUCCEEDED", duration: expect.any(Object) });
        
        const metadataRes = await handle("GET", `/resource-renderer/api/${previewRid}/metadata`);
        expect(metadataRes.status).toBe(200);
        expect(await metadataRes.json()).toEqual({ pageCount: 1, title: "Test Report" });
        
        const streamRes = await handle("GET", `/resource-renderer/api/${previewRid}/stream`);
        expect(streamRes.status).toBe(200);
        expect(streamRes.headers.get("content-type")).toBe("application/octet-stream");
        
        const cancelRes = await handle("POST", `/resource-renderer/api/${previewRid}/cancel`);
        expect(cancelRes.status).toBe(204);
        
        const forceFinishRes = await handle("POST", `/resource-renderer/api/${previewRid}/force-finish`);
        expect(forceFinishRes.status).toBe(204);
    });

    test("handles legacy report render flow", async () => {
        const rid = "ri.report.main.report.test-legacy";
        const renderRes = await handle("POST", `/resource-renderer/api/report/${rid}`, { title: "Legacy Report" });
        expect(renderRes.status).toBe(200);
        const renderBody = await renderRes.json();
        expect(typeof renderBody).toBe("string");
        expect(renderBody).toContain("ri.resource-renderer.main.preview.");
    });
});
