import { expect, test } from "bun:test";
import service from "../services/logic-annotations";

const call = async (path: string, value: unknown) => {
 const url = new URL(`http://localhost/ai-fde/api${path}`);
 const response = await service.handle({ req: new Request(url, { method: "PUT" }), url, path: url.pathname, method: "PUT", body: async () => value });
 if (!response) throw new Error(`Unhandled ${path}`);
 return response;
};

test("upserts execution and block annotations and lists only requested executions", async () => {
 const executionId = crypto.randomUUID();
 const otherId = crypto.randomUUID();
 const block = { stackTrace: [{ transform: "one" }], header: "First", summary: "old" };
 expect((await call("/annotations/upsert", { requests: [{ executionId, header: "Run", summary: "Initial", blockAnnotations: [block] }, { executionId: otherId, header: "Other", blockAnnotations: [] }] })).status).toBe(200);
 expect((await call("/annotations/upsert", { requests: [{ executionId, summary: "Revised", blockAnnotations: [{ ...block, summary: "new" }, { stackTrace: [{ transform: "two" }], header: "Second" }] }] })).status).toBe(200);
 const response = await call("/annotations/list", { executionIds: [executionId, "unknown"] });
 expect(response.status).toBe(200);
 const { executionSummaries } = await response.json();
 expect(executionSummaries).toEqual([{ logicExecutionAnnotation: { executionId, header: "Run", summary: "Revised" }, logicBlockAnnotations: [{ ...block, summary: "new" }, { stackTrace: [{ transform: "two" }], header: "Second" }] }]);
 expect((await (await call("/annotations/list", { executionIds: [otherId] })).json()).executionSummaries[0].logicExecutionAnnotation.header).toBe("Other");
 expect((await call("/annotations/upsert", { requests: [{ blockAnnotations: [] }] })).status).toBe(400);
});
