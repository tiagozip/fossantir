import { expect, test } from "bun:test";
import worker from "../services/foundry-stream-worker";
import { runs } from "../services/job-tracker";

test("pod diagnostics return dummy octet streams instead of 404", async () => {
    const run = runs()[0];
    expect(run).toBeDefined();

    const podName = `stream-worker-${run.jobId.split(".").at(-1)}-0`;

    const get = async (kind: string) => {
        const path = `/stream-worker/api/stream-worker/${run.jobId}/${podName}/${kind}`;
        const url = new URL(`http://localhost${path}`);
        return worker.handle({
            url,
            path,
            method: "GET",
            req: new Request(url),
            body: async () => null,
        });
    };

    const threadDump = await get("threaddump");
    expect(threadDump?.status).toBe(200);
    expect(threadDump?.headers.get("content-type")).toBe("application/octet-stream");
    expect(await threadDump?.text()).toInclude("Full thread dump");

    const heapDump = await get("heapdump");
    expect(heapDump?.status).toBe(200);
    expect(await heapDump?.text()).toInclude("JAVA PROFILE 1.0.2");

    const jfr = await get("jfr");
    expect(jfr?.status).toBe(200);
    expect(await jfr?.text()).toInclude("FLR");
});
