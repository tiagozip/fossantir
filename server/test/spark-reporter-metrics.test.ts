import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";
import { recordSparkRun, type SparkRunReport, sparkVersion } from "../services/spark-reporter";

beforeAll(async () => {
	await loadServices();
});

const call = async (method: string, path: string, body?: BodyInit, type = "text/plain") => {
	const url = new URL(`http://localhost/spark-reporter/api${path}`);
	const req = new Request(url, { method, body, headers: body === undefined ? {} : { "content-type": type } });
	const response = await dispatch(req, url, url.pathname);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};
const get = (jobId: string) => call("GET", `/metrics/executors/${jobId}`);

const task = { taskId: 1, stageId: 1, attemptId: 0, host: "local", status: "SUCCESS" as const, launchedAt: "2025-01-01T00:00:00Z", durationMs: 5 };
const baseReport = (applicationId: string): SparkRunReport => ({
	applicationId,
	name: "report",
	user: "admin",
	sparkVersion,
	completed: false,
	startedAt: "2025-01-01T00:00:00Z",
	environment: { javaVersion: "", scalaVersion: "", sparkProperties: {} },
	jobs: [],
	stages: [],
	sql: [],
	tasks: [],
});

const jstack = `2025-01-01 00:00:00
Full thread dump OpenJDK 64-Bit Server VM:

"main" #1 prio=5 os_prio=0 tid=0x1 nid=0x2 waiting on condition
   java.lang.Thread.State: TIMED_WAITING (sleeping)
	at java.lang.Thread.sleep(Native Method)
	at org.example.Driver.main(Driver.java:12)
	- locked <0x00000000f0000001> (a java.lang.Object)

"dag-scheduler-event-loop" #42 daemon prio=5 tid=0x3 nid=0x4 runnable
   java.lang.Thread.State: RUNNABLE
	at org.apache.spark.util.EventLoop$$anon$1.run(EventLoop.scala:49)
`;

const histogram = ` num     #instances         #bytes  class name (module)
-------------------------------------------------------
   1:            10            160  java.lang.String (java.base)
   2:             3           4096  [B (java.base)
Total            13           4256
`;

test("executor ids derive from each recorded Spark application", async () => {
	const applicationId = `app-${crypto.randomUUID()}`;
	const report = { ...baseReport(applicationId), completed: true, tasks: [{ ...task, executorId: "10" }, { ...task, taskId: 2, executorId: "2" }, { ...task, taskId: 3, executorId: "2" }] };
	await recordSparkRun(report);
	const response = await get(applicationId);
	expect(response.status).toBe(200);
	expect(await response.json()).toEqual(["2", "10"]);
	expect(await (await get(`${applicationId}.1`)).json()).toEqual(["2", "10"]);
	await recordSparkRun({ ...report, tasks: [{ ...task, executorId: "3" }] });
	expect(await (await get(applicationId)).json()).toEqual(["3"]);
	const attemptReport = { ...report, applicationId: `${applicationId}.1`, tasks: [{ ...task, executorId: "5" }] };
	await recordSparkRun(attemptReport);
	expect(await (await get(attemptReport.applicationId)).json()).toEqual(["5"]);
	expect(await (await get(`${applicationId}.2`)).json()).toEqual(["3"]);
	expect((await get("missing-application")).status).toBe(404);
});

test("stack traces come from captured dumps, not task metadata", async () => {
	const jobId = `app-${crypto.randomUUID()}`;
	await recordSparkRun({
		...baseReport(jobId),
		tasks: [
			{ ...task, taskId: 7, stageId: 3, status: "RUNNING", executorId: "1" },
			{ ...task, taskId: 8, executorId: "2" },
		],
	});
	expect((await call("GET", `/metrics/stack-trace/${jobId}/1`)).status).toBe(404);
	expect((await call("GET", `/metrics/stack-trace/${jobId}/2`)).status).toBe(404);
	expect((await call("GET", `/metrics/stack-trace/${jobId}/driver`)).status).toBe(404);

	const captured = { stackTraces: [{ threadId: 99, threadName: "shuffle-client", threadState: "WAITING", holdingLocks: ["lock-a"], stackTrace: ["a.B.c(B.java:1)"] }] };
	const put = await call("PUT", `/metrics/stack-trace/${jobId}/2`, JSON.stringify(captured), "application/json");
	expect(await put.json()).toEqual({ executorId: "2", threadCount: 1 });
	expect(await (await call("GET", `/metrics/stack-trace/${jobId}/2`)).json()).toEqual(captured);
	expect((await call("PUT", `/metrics/stack-trace/${jobId}/2`, JSON.stringify({ stackTraces: [{ threadId: "x" }] }), "application/json")).status).toBe(400);

	expect((await call("GET", `/metrics/stack-trace/${jobId}/driver-jstack`)).status).toBe(404);
	const jstackPut = await call("PUT", `/metrics/stack-trace/${jobId}/driver-jstack`, jstack);
	expect(await jstackPut.json()).toEqual({ executorId: "driver", threadCount: 2 });
	const parsed = await (await call("GET", `/metrics/stack-trace/${jobId}/driver-jstack`)).json();
	expect(parsed.stackTraces).toEqual([
		{ threadId: 1, threadName: "main", threadState: "TIMED_WAITING", holdingLocks: ["java.lang.Object@0x00000000f0000001"], stackTrace: ["java.lang.Thread.sleep(Native Method)", "org.example.Driver.main(Driver.java:12)"] },
		{ threadId: 42, threadName: "dag-scheduler-event-loop", threadState: "RUNNABLE", holdingLocks: [], stackTrace: ["org.apache.spark.util.EventLoop$$anon$1.run(EventLoop.scala:49)"] },
	]);
	const driver = await (await call("GET", `/metrics/stack-trace/${jobId}/driver`)).json();
	expect(driver.stackTraces.map((thread: { threadName: string }) => thread.threadName)).toEqual(["main", "dag-scheduler-event-loop"]);

	const all = await (await call("GET", `/metrics/stack-trace/${jobId}`)).json();
	expect(Object.keys(all).sort()).toEqual(["1", "2", "driver"]);
	expect(all.driver.type).toBe("executorStackTraces");
	expect(all.driver.executorStackTraces.stackTraces).toHaveLength(2);
	expect(all["1"].type).toBe("error");
	expect(all["2"].executorStackTraces).toEqual(captured);
	const driverCapture = { stackTraces: [{ ...captured.stackTraces[0], threadName: "driver-worker" }] };
	expect((await call("PUT", `/metrics/stack-trace/${jobId}/driver`, JSON.stringify(driverCapture), "application/json")).status).toBe(200);
	expect(await (await call("GET", `/metrics/stack-trace/${jobId}/driver`)).json()).toEqual(driverCapture);
	expect(await (await call("GET", `/metrics/stack-trace/${jobId}/driver-jstack`)).json()).toEqual(parsed);
	const afterCapture = await (await call("GET", `/metrics/stack-trace/${jobId}`)).json();
	expect(afterCapture.driver.executorStackTraces).toEqual(driverCapture);
	expect(afterCapture["2"].executorStackTraces).toEqual(captured);
	expect((await call("GET", "/metrics/stack-trace/missing-job")).status).toBe(404);
	expect((await call("PUT", `/metrics/stack-trace/${jobId}/driver-jstack`, "no threads here")).status).toBe(400);
});

test("driver memory histogram is parsed and re-ranked by retained bytes", async () => {
	const jobId = `app-${crypto.randomUUID()}`;
	await recordSparkRun(baseReport(jobId));
	expect((await call("GET", `/metrics/memory-histogram/${jobId}`)).status).toBe(404);
	expect(await (await call("PUT", `/metrics/memory-histogram/${jobId}`, histogram)).json()).toEqual({ classCount: 2 });
	const text: string = await (await call("GET", `/metrics/memory-histogram/${jobId}.0`)).json();
	const lines = text.split("\n");
	expect(lines[2]).toMatch(/^\s+1:\s+3\s+4096\s+\[B \(java\.base\)$/);
	expect(lines[3]).toMatch(/^\s+2:\s+10\s+160\s+java\.lang\.String \(java\.base\)$/);
	expect(lines[4]).toMatch(/^Total\s+13\s+4256$/);
	expect((await call("PUT", `/metrics/memory-histogram/${jobId}`, "garbage")).status).toBe(400);
	expect((await call("GET", "/metrics/memory-histogram/missing-job")).status).toBe(404);
});

test("jfr recordings round trip as octet streams per executor", async () => {
	const jobId = `app-${crypto.randomUUID()}`;
	await recordSparkRun({ ...baseReport(jobId), tasks: [{ ...task, executorId: "1" }] });
	expect((await call("GET", `/metrics/jfr/${jobId}/driver`)).status).toBe(404);
	const driverBytes = new Uint8Array([0x46, 0x4c, 0x52, 0x00, 0, 2, 0, 1, 9, 9]);
	const executorBytes = new Uint8Array([0x46, 0x4c, 0x52, 0x00, 7, 7, 7]);
	expect(await (await call("PUT", `/metrics/jfr/${jobId}/driver`, driverBytes, "application/octet-stream")).json()).toEqual({ executorId: "driver", size: 10 });
	expect(await (await call("PUT", `/metrics/jfr/${jobId}/executor/3`, executorBytes, "application/octet-stream")).json()).toEqual({ executorId: "3", size: 7 });
	const driver = await call("GET", `/metrics/jfr/${jobId}/driver`);
	expect(driver.headers.get("content-type")).toBe("application/octet-stream");
	expect(new Uint8Array(await driver.arrayBuffer())).toEqual(driverBytes);
	const executor = await call("GET", `/metrics/jfr/${jobId}/executor/3`);
	expect(new Uint8Array(await executor.arrayBuffer())).toEqual(executorBytes);
	const replacement = new Uint8Array([0x46, 0x4c, 0x52, 0x00, 8]);
	expect((await call("PUT", `/metrics/jfr/${jobId}/executor/3`, replacement, "application/octet-stream")).status).toBe(200);
	expect(new Uint8Array(await (await call("GET", `/metrics/jfr/${jobId}/executor/3`)).arrayBuffer())).toEqual(replacement);
	expect(new Uint8Array(await (await call("GET", `/metrics/jfr/${jobId}/driver`)).arrayBuffer())).toEqual(driverBytes);
	expect((await call("GET", `/metrics/jfr/${jobId}/executor/1`)).status).toBe(404);
	expect(await (await get(jobId)).json()).toEqual(["1", "3"]);
	expect((await call("PUT", `/metrics/jfr/${jobId}/executor/1`, new Uint8Array([1, 2, 3, 4]), "application/octet-stream")).status).toBe(400);
	expect((await call("GET", "/metrics/jfr/missing-job/driver")).status).toBe(404);
});
