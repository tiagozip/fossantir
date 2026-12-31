import { expect, test } from "bun:test";
import "./setup";
import { dispatch, loadServices } from "../router";

await loadServices();
import { kvGet, pg } from "../db";

const call = async (method: string, suffix: string, data?: unknown) => {
	const path = `/magritte-coordinator/api${suffix}`;
	const url = new URL(path, "http://localhost");
	const response = await dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, ...(method === "GET" ? {} : { body: JSON.stringify(data ?? {}) }) }), url, path);
	expect(response?.status).toBe(200);
	return response?.json();
};

test("task store accepts the bundled scoped-token task request", async () => {
	const sourceId = "source/with space";
	const sourcePath = `/task-store/tasks/source/${encodeURIComponent(sourceId)}`;
	const request = { branch: "master", inputs: { source: { inputType: "magritte-source", rid: sourceId } }, outputs: { result: { outputType: "DATASET", rid: "ri.foundry.main.dataset.task-result" } }, taskConfig: { task: { query: "first" } }, sparkProfiles: [] };
	await call("POST", `/task-store/source-metadata/${encodeURIComponent(sourceId)}`, { name: "scoped" });
	await call("POST", "/task-store/task", request);
	const first = await call("GET", sourcePath);
	expect(first.sourceMetadata).toEqual({ name: "scoped" });
	expect(first.tasks).toHaveLength(1);
	expect(first.tasks[0]).toMatchObject({ ...request, sourceId });
	const jobSpecRid = first.tasks[0].jobSpecRid;
	expect(jobSpecRid).toStartWith("ri.build2.main.job-spec.");
	await call("POST", "/task-store/tasks", { tasks: [{ ...request, taskConfig: { task: { query: "updated" } } }, { ...request, branch: "dev" }] });
	const updated = await call("GET", sourcePath);
	expect(updated.tasks).toHaveLength(2);
	expect(updated.tasks.find((task: { jobSpecRid: string }) => task.jobSpecRid === jobSpecRid).taskConfig.task.query).toBe("updated");
	const stored = await pg`select task from magritte_tasks where job_spec_rid = ${jobSpecRid}`;
	expect(stored[0].task.taskConfig.task.query).toBe("updated");
	for (const task of updated.tasks) await call("DELETE", `/task-store/task/${encodeURIComponent(task.jobSpecRid)}`);
	expect((await call("GET", sourcePath)).tasks).toEqual([]);
});

test("task store upserts, lists by source and deletes tasks", async () => {
	const sourceId = "test-source";
	const a = { jobSpecRid: "job-a", sourceId, revision: 1 };
	const b = { jobSpecRid: "job-b", sourceId };
	const other = { jobSpecRid: "job-c", sourceId: "other-source" };
	await call("POST", "/task-store/source-metadata/test-source", { name: "example" });
	await call("POST", "/task-store/task", a);
	expect(await call("GET", "/task-store/tasks/source/test-source")).toEqual({ tasks: [a], sourceMetadata: { name: "example" } });
	const replacement = { ...a, revision: 2 };
	await call("POST", "/task-store/tasks", { tasks: [b, replacement, other] });
	expect((await call("GET", "/task-store/tasks/source/test-source")).tasks).toEqual([replacement, b]);
	const invalidPath = "/magritte-coordinator/api/task-store/tasks";
	const invalidUrl = new URL(invalidPath, "http://localhost");
	const invalid = await dispatch(new Request(invalidUrl, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ tasks: [{ ...replacement, revision: 99 }, { sourceId }] }),
	}), invalidUrl, invalidPath);
	expect(invalid?.status).toBe(400);
	expect((await call("GET", "/task-store/tasks/source/test-source")).tasks).toEqual([replacement, b]);
	await call("DELETE", "/task-store/task/job-a");
	expect((await call("GET", "/task-store/tasks/source/test-source")).tasks).toEqual([b]);
	expect(await call("GET", "/task-store/tasks/source/other-source")).toEqual({ tasks: [other] });
	expect(await kvGet("task-store-source-metadata", sourceId)).toEqual({ name: "example" });
	const rows = await pg`select task from magritte_tasks where source_id = ${sourceId}`;
	expect(rows.map((row) => row.task)).toEqual([b]);
	await call("POST", "/task-store/task", { ...b, sourceId: "other-source", revision: 3 });
	expect((await call("GET", "/task-store/tasks/source/test-source")).tasks).toEqual([]);
	expect((await call("GET", "/task-store/tasks/source/other-source")).tasks).toContainEqual({ ...b, sourceId: "other-source", revision: 3 });
	await call("POST", "/task-store/source-metadata/other-source", { name: "second" });
	expect((await call("GET", "/task-store/tasks/source/other-source")).sourceMetadata).toEqual({ name: "second" });
	expect((await call("GET", "/task-store/tasks/source/test-source")).sourceMetadata).toEqual({ name: "example" });
	await call("POST", "/task-store/task", { task: { jobSpecRid: "job-d", sourceId: "other-source" } });
	expect((await call("GET", "/task-store/tasks/source/other-source")).tasks.map((task: { jobSpecRid: string }) => task.jobSpecRid)).toEqual(["job-b", "job-c", "job-d"]);
	await call("POST", "/task-store/tasks", [{ jobSpecRid: "job-e", sourceId: "other-source" }]);
	expect((await call("GET", "/task-store/tasks/source/other-source")).tasks.map((task: { jobSpecRid: string }) => task.jobSpecRid)).toEqual(["job-b", "job-c", "job-d", "job-e"]);
	const missingSource = new URL("/magritte-coordinator/api/task-store/task", "http://localhost");
	expect((await dispatch(new Request(missingSource, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jobSpecRid: "job-x" }) }), missingSource, missingSource.pathname))?.status).toBe(400);
	for (const id of ["job-d", "job-e"]) await call("DELETE", `/task-store/task/${id}`);
	await call("DELETE", "/task-store/task/job-b");
	await call("DELETE", "/task-store/task/job-c");
	expect((await call("GET", "/task-store/tasks/source/other-source")).tasks).toEqual([]);
});
