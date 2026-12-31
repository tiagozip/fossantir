import { beforeAll, expect, test } from "bun:test";
import { pg } from "../db";
import { dispatch, loadServices } from "../router";

beforeAll(async () => {
	await loadServices();
});

const call = async (method: string, path: string, payload?: unknown) => {
	const url = new URL(path, "http://localhost");
	const response = await dispatch(
		new Request(url, {
			method,
			headers: { "content-type": "application/json" },
			body: payload === undefined ? undefined : JSON.stringify(payload),
		}),
		url,
		url.pathname,
	);
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return { status: response.status, body: response.status === 204 ? undefined : await response.json() };
};

const write = async (method: string, path: string, value?: unknown) => {
	expect((await call(method, path, value)).status).toBe(204);
};

const read = async (path: string) => {
	const result = await call("GET", path);
	expect(result.status).toBe(200);
	return result.body;
};

test("reporter operations persist job, module and execution data across requests", async () => {
	const job = `ops-${crypto.randomUUID()}`;
	const module = `module-${crypto.randomUUID()}`;
	const metadata = { resourceChannel: "interactive" };
	const environment = { sparkVersion: "3.5" };
	const dependencies = [{ name: "arrow", version: "1" }];
	const resolution = { previousJobId: "previous" };

	for (const [path, value] of [
		[`/spark-reporter/api/metadata/${job}`, metadata],
		[`/spark-reporter/api/envSettings/${job}`, environment],
		[`/spark-reporter/api/jobs/${job}/dependencies`, dependencies],
		[`/spark-reporter/api/incremental-resolution/${job}`, resolution],
	] as const) {
		await write("POST", path, value);
		expect(await read(path)).toEqual(value);
	}

	await write("POST", "/spark-reporter/api/module", { rid: module, version: "1" });
	await write("POST", `/spark-reporter/api/module/job/${job}`, module);
	expect(await read(`/spark-reporter/api/module/job/${job}`)).toMatchObject({ rid: module, version: "1" });
	await write("POST", "/spark-reporter/api/module/v2", { rid: module, version: "2" });
	await write("POST", `/spark-reporter/api/module/${module}`, 4);
	await write("POST", `/spark-reporter/api/module-metadata/${job}`, { namespace: "local" });
	await write("POST", `/spark-reporter/api/${module}/finish`, { timestamp: 12 });
	expect(await read(`/spark-reporter/api/module/job/${job}`)).toMatchObject({
		version: "2", maxJobConcurrency: 4, namespace: "local", finished: { timestamp: 12 },
	});

	await write("POST", `/spark-reporter/api/jobs/${job}/start`, { timestamp: 1 });
	await write("POST", `/spark-reporter/api/owningRid/register/${job}/resource-one`);
	await write("POST", `/spark-reporter/api/${module}/${job}/3/0`, { stageAttemptInfo: { stageStatus: "RUNNING", numTasks: 5 } });
	const progress = await read(`/spark-reporter/api/${job}`);
	expect(progress.jobGroupMetadata).toMatchObject({ ...metadata, owningRid: "resource-one", started: { timestamp: 1 } });
	expect(progress.jobGroupProgress.isProgressComplete).toBe(false);
	expect(progress.jobGroupProgress.stageProgress[3][0].stageAttemptInfo).toMatchObject({
		numTasks: 5,
		stageAttemptId: { stageId: 3, attemptNumber: 0 },
	});
	expect((await read(`/spark-reporter/api/${job}/progress`)).stageProgress).toEqual(progress.jobGroupProgress.stageProgress);
	await write("POST", `/spark-reporter/api/job/${job}/finished`);
	expect((await read(`/spark-reporter/api/${job}`)).jobGroupProgress.isProgressComplete).toBe(true);
	await write("POST", `/spark-reporter/api/jobs/${job}/finish`, { timestamp: 2 });
	expect((await read(`/spark-reporter/api/${job}`)).jobGroupMetadata.finished).toEqual({ timestamp: 2 });

	for (const [path, collection, field, id] of [
		[`/spark-reporter/api/graph/rdd/${job}/7`, `/spark-reporter/api/graph/sparkJobId/${job}`, "sparkJobIds", 7],
		[`/spark-reporter/api/graph/queryplan/${job}/8`, `/spark-reporter/api/graph/queryplan/sparkExecutionId/${job}`, "sparkExecutionIds", 8],
	] as const) {
		const value = { nodes: [{ id, label: "Scan" }], edges: [] };
		await write("PUT", path, value);
		expect(await read(path)).toEqual(value);
		expect(await read(collection)).toEqual({ [field]: [id] });
	}
	const plan = { queryString: "select count(*)" };
	await write("PUT", `/spark-reporter/api/queryplan/${job}/7/OPTIMIZED`, plan);
	expect(await read(`/spark-reporter/api/queryplan/${job}/7/OPTIMIZED`)).toEqual(plan);

	const before = (await pg`select value from kv where namespace = 'spark-reporter' and key = 'eventOffset'`)[0]?.value?.offset ?? 0;
	await write("POST", "/spark-reporter/api/offset/13");
	const after = (await pg`select value from kv where namespace = 'spark-reporter' and key = 'eventOffset'`)[0]?.value?.offset;
	expect(after).toBe(before + 13);
	expect((await call("GET", `/spark-reporter/api/graph/rdd/${job}-other/7`)).status).toBe(404);
});

test("reporter replacements preserve unrelated jobs and stage attempts", async () => {
	const job = `ops-${crypto.randomUUID()}`;
	const other = `ops-${crypto.randomUUID()}`;
	const module = `module-${crypto.randomUUID()}`;
	for (const field of ["metadata", "envSettings", "incremental-resolution"] as const) {
		const path = `/spark-reporter/api/${field}/${job}`;
		const otherPath = `/spark-reporter/api/${field}/${other}`;
		await write("POST", path, { version: 1, removed: true });
		await write("POST", otherPath, { version: 3 });
		await write("POST", path, { version: 2 });
		expect(await read(path)).toEqual({ version: 2 });
		expect(await read(otherPath)).toEqual({ version: 3 });
	}
	await write("POST", `/spark-reporter/api/jobs/${job}/dependencies`, ["old"]);
	await write("POST", `/spark-reporter/api/jobs/${job}/dependencies`, ["new"]);
	expect(await read(`/spark-reporter/api/jobs/${job}/dependencies`)).toEqual(["new"]);
	for (const attempt of [0, 1]) {
		await write("POST", `/spark-reporter/api/${module}/${job}/3/${attempt}`, {
			stageAttemptInfo: { numTasks: attempt + 4 },
		});
	}
	await write("POST", `/spark-reporter/api/${module}/${job}/3/1`, {
		stageAttemptInfo: { numTasks: 9 },
	});
	const progress = await read(`/spark-reporter/api/${job}/progress`);
	expect(progress.stageProgress[3]).toHaveLength(2);
	expect(progress.stageProgress[3][0].stageAttemptInfo.numTasks).toBe(4);
	expect(progress.stageProgress[3][1].stageAttemptInfo.numTasks).toBe(9);
	expect((await read(`/spark-reporter/api/${other}/progress`)).stageProgress).toEqual({});
	await write("POST", `/spark-reporter/api/job/${job}/finished`);
	await write("POST", `/spark-reporter/api/jobs/${job}/start`, { timestamp: 20 });
	expect((await read(`/spark-reporter/api/${job}`)).jobGroupProgress.isProgressComplete).toBe(false);
	for (const kind of ["rdd", "queryplan"]) {
		const path = `/spark-reporter/api/graph/${kind}/${job}/2`;
		const otherPath = `/spark-reporter/api/graph/${kind}/${other}/2`;
		await write("PUT", path, { nodes: ["old"] });
		await write("PUT", otherPath, { nodes: ["other"] });
		await write("PUT", path, { nodes: ["replacement"] });
		expect(await read(path)).toEqual({ nodes: ["replacement"] });
		expect(await read(otherPath)).toEqual({ nodes: ["other"] });
	}
	const before = (await pg`select value from kv where namespace = 'spark-reporter' and key = 'eventOffset'`)[0]?.value?.offset ?? 0;
	await write("POST", "/spark-reporter/api/offset/-5");
	const after = (await pg`select value from kv where namespace = 'spark-reporter' and key = 'eventOffset'`)[0]?.value?.offset;
	expect(after).toBe(before - 5);
});

test("typed and grouped execution updates expose the latest plan without dropping sibling types", async () => {
	const job = `ops-${crypto.randomUUID()}`;
	const analyzed = { queryString: "Project [id]" };
	const physical = { queryString: "LocalTableScan" };
	const optimized = { queryString: "Filter [id > 7]" };
	const executionPath = `/spark-reporter/api/queryplan/v3/${job}/8`;
	await write("PUT", `/spark-reporter/api/queryplan/v2/${job}/8/7/OPTIMIZED`, analyzed);
	await write("PUT", executionPath, { OPTIMIZED: optimized, PHYSICAL: physical });
	expect(await read(`/spark-reporter/api/queryplan/v2/${job}/8/OPTIMIZED`)).toEqual(optimized);
	await write("PUT", `/spark-reporter/api/queryplan/v2/${job}/8/7/OPTIMIZED`, analyzed);
	expect(await read(executionPath)).toEqual({ OPTIMIZED: analyzed, PHYSICAL: physical });
	expect(await read(`/spark-reporter/api/queryplan/v2/sparkJobId/${job}/OPTIMIZED`)).toEqual({ sparkExecutionIds: [8] });
	expect(await read(`/spark-reporter/api/queryplan/v2/sparkJobId/${job}/PHYSICAL`)).toEqual({ sparkExecutionIds: [8] });
	expect(await read(`/spark-reporter/api/queryplan/v2/sparkJobId/${job}/ANALYZED`)).toEqual({ sparkExecutionIds: [] });
	const persisted = (await pg`select value from kv where namespace = 'spark-reporter' and key = ${`plans:${job}`}`)[0]?.value;
	expect(persisted).toHaveLength(2);
	expect(persisted).toEqual(expect.arrayContaining([
		expect.objectContaining({ planType: "OPTIMIZED", value: analyzed }),
		expect.objectContaining({ value: { OPTIMIZED: optimized, PHYSICAL: physical } }),
	]));
});
