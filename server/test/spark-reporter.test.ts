import { expect, test } from "bun:test";
import { pg } from "../db";
import { dispatch, loadServices } from "../router";

await loadServices();

const call = async (path: string, method: string, payload?: unknown) => {
	const fullPath = path.startsWith("/spark-reporter/api/") ? path : `/spark-reporter/api${path}`;
	const url = new URL(`http://localhost${fullPath}`);
	const response = await dispatch(new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: method === "GET" ? undefined : JSON.stringify(payload ?? {}),
	}), url, url.pathname);
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return { status: response.status, data: response.status === 204 ? undefined : await response.json() };
};

const stored = async (key: string) => (await pg`select value from kv where namespace = 'spark-reporter' and key = ${key}`)[0]?.value;
const post = async (path: string, payload?: unknown) => expect((await call(path, "POST", payload)).status).toBe(204);
const stage = (status: string, tasks = 3) => ({stageAttemptInfo:{stageStatus:status, numTasks:tasks}, succeededTaskMetrics:{numTasks:status === "SUCCEEDED" ? tasks : 0}});

test("metadata, environment, dependencies and incremental resolution round trip independently", async () => {
	for (const [path, payload] of [
		["/metadata/settings-job", {jobId:"settings-job", resourceChannel:"batch"}],
		["/envSettings/settings-job", {sparkVersion:"3.5", driverRequestedMemory:"1g"}],
		["/jobs/settings-job/dependencies", [{name:"numpy", version:"1.2"}]],
		["/incremental-resolution/settings-job", {incremental:true, previousJobId:"old-job"}],
	] as const) {
		await post(path, payload);
		expect((await call(path, "GET")).data).toEqual(payload);
	}
	await post("/envSettings/settings-job", {sparkVersion:"4.0"});
	expect((await call("/envSettings/settings-job", "GET")).data).toEqual({sparkVersion:"4.0"});
	expect((await call("/metadata/settings-job", "GET")).data.resourceChannel).toBe("batch");
	expect((await call("/envSettings/absent", "GET")).status).toBe(404);
	expect((await call("/metadata/absent", "POST", [])).status).toBe(400);
});

test("job lifecycle, stage retries, ownership and transactions feed progress and batches", async () => {
	await post("/jobs/progress-job/start", {timestamp:1000});
	await post("/metadata/progress-job", {resourceChannel:"interactive"});
	await post("/owningRid/register/progress-job/dataset-owner");
	await post("/transactions/register/progress-job", ["txn-one"]);
	await post("/module-one/progress-job/2/0", stage("FAILED"));
	await post("/module-one/progress-job/2/1", stage("RUNNING", 5));
	const running = await call("/spark-reporter/api/progress-job", "GET");
	expect(running.status).toBe(200);
	expect(running.data.jobGroupMetadata).toMatchObject({resourceChannel:"interactive", owningRid:"dataset-owner", transactions:["txn-one"], started:{timestamp:1000}});
	expect(running.data.jobGroupProgress.isProgressComplete).toBe(false);
	expect(running.data.jobGroupProgress.stageProgress[2]).toHaveLength(2);
	expect(running.data.jobGroupProgress.stageProgress[2][1].stageAttemptInfo.stageAttemptId).toEqual({stageId:2, attemptNumber:1});
	expect((await call("/spark-reporter/api/batch", "POST", ["progress-job", "unknown"])).data).toEqual({"progress-job":running.data});
	expect((await call("/progress/jobs/batch", "POST", ["progress-job"])).data["progress-job"].progress[2].stageAttemptInfo.stageStatus).toBe("RUNNING");
	await post("/module-one/progress-job/2/1", stage("SUCCEEDED", 5));
	await post("/job/progress-job/finished");
	expect((await call("/progress-job", "GET")).data.jobGroupProgress.isProgressComplete).toBe(true);
	await post("/jobs/progress-job/finish", {timestamp:4000, status:"SUCCEEDED"});
	expect((await call("/progress-job", "GET")).data.jobGroupMetadata.finished).toEqual({timestamp:4000, status:"SUCCEEDED"});
	expect((await stored("job:progress-job")).stages[2][1].stageAttemptInfo.numTasks).toBe(5);
	expect((await call("/progress/jobs/batch", "POST", ["progress-job"])).data["progress-job"].progress[2].stageAttemptInfo.stageStatus).toBe("SUCCEEDED");
	expect((await call("/module-one/progress-job/2/0", "POST", {stageAttemptInfo:{stageId:9}})).status).toBe(400);
	expect((await call("/module-one/progress-job/2/0", "POST", {stageAttemptInfo:{stageAttemptId:{stageId:9, attemptNumber:0}}})).status).toBe(400);
	expect((await call("/unknown", "GET")).status).toBe(404);
});

test("paged progress covers every stage without mixing jobs", async () => {
	await post("/jobs/paged-job/start", 1000);
	for (let id = 0; id < 51; id++) await post(`/module-page/paged-job/${id}/0`, stage("RUNNING", id + 1));
	const first = await call("/paged-job/progress", "GET");
	expect(first.status).toBe(200);
	expect(Object.keys(first.data.stageProgress)).toHaveLength(50);
	expect(first.data.nextPageToken).toBe("50");
	const last = await call(`/paged-job/progress?pageToken=${first.data.nextPageToken}`, "GET");
	expect(Object.keys(last.data.stageProgress)).toEqual(["50"]);
	expect(last.data.stageProgress[50][0].stageAttemptInfo.numTasks).toBe(51);
	expect(last.data.nextPageToken).toBeNull();
	expect((await call("/batch", "POST", ["paged-job"])).data["paged-job"].jobGroupProgress).toEqual({isProgressComplete:false, stageProgress:{}});
	expect((await call("/paged-job/progress?pageToken=-1", "GET")).status).toBe(400);
});

test("module versions, metadata, concurrency, executors and finish persist", async () => {
	await post("/spark-reporter/api/module", {rid:"module-config", type:"SPARK", version:"1"});
	await post("/module/job/module-job", "module-config");
	expect((await call("/module/job/module-job", "GET")).data).toMatchObject({rid:"module-config", version:"1"});
	await post("/module/v2", {rid:"module-config", version:"2", backendName:"local"});
	await post("/module/module-config", 3);
	await post("/spark-module/module-config/executors", 7);
	await post("/module-metadata/module-job", {kubernetesNamespace:"local-jobs"});
	await post("/module-config/finish", {timestamp:5000});
	const info = await call("/module/job/module-job", "GET");
	expect(info.status).toBe(200);
	expect(info.data).toMatchObject({version:"2", type:"SPARK", maxJobConcurrency:3, executorCount:7, kubernetesNamespace:"local-jobs", finished:{timestamp:5000}});
	expect((await stored("module:module-config")).executorCount).toBe(7);
	expect((await call("/module/invalid", "POST", -1)).status).toBe(400);
});

test("resource events calculate core seconds and filter batch lookups", async () => {
	const job = `resource-${crypto.randomUUID()}`;
	await post(`/resources/${job}/reserved`, {cores:4, timestamp:1000});
	await post(`/resources/${job}/released`, {timestamp:3500});
	await post(`/resources/${job}/reserved`, {cores:2, timestamp:4000});
	await post(`/resources/${job}/released`, {timestamp:6000});
	const resources = await call(`/resources/${job}`, "GET");
	expect(resources.status).toBe(200);
	expect(resources.data.scheduledCoreSec).toBe(14);
	expect(resources.data.reservations).toHaveLength(2);
	expect((await call("/resources/batch", "POST", [job, "not-a-job"])).data).toEqual({[job]:resources.data});
	expect((await call(`/resources/${job}/reserved`, "POST", {cores:-3})).status).toBe(400);
});

test("query plans and resource accounting share RID locators and persist replacements", async () => {
	const job = `assigned-${crypto.randomUUID()}`;
	const rid = `ri.foundry.main.job.${job}`;
	const module = `module-${crypto.randomUUID()}`;
	const plan = { queryString: "Project [id]" };
	const replacement = { queryString: "Filter [id > 10]" };
	const physical = { queryString: "Scan local" };
	for (const [path, value] of [
		[`/queryplan/${rid}/4/OPTIMIZED`, plan],
		[`/queryplan/v2/${rid}/9/4/OPTIMIZED`, plan],
		[`/queryplan/v3/${rid}/11`, { PHYSICAL: physical }],
	] as const) {
		expect((await call(path, "PUT", value)).status).toBe(204);
	}
	expect((await call(`/queryplan/sparkJobId/${job}/OPTIMIZED`, "GET")).data).toEqual({ sparkJobIds: [4] });
	expect((await call(`/queryplan/v2/${job}/9/OPTIMIZED`, "GET")).data).toEqual(plan);
	expect((await call(`/queryplan/v2/sparkJobId/${job}/PHYSICAL`, "GET")).data).toEqual({ sparkExecutionIds: [11] });
	expect((await call(`/queryplan/v3/${job}/11`, "GET")).data).toEqual({ PHYSICAL: physical });
	expect((await call(`/queryplan/v2/${job}/9/5/OPTIMIZED`, "PUT", replacement)).status).toBe(204);
	expect((await call(`/queryplan/v2/${rid}/9/OPTIMIZED`, "GET")).data).toEqual(replacement);
	expect(await stored(`plans:${job}`)).toEqual(expect.arrayContaining([
		expect.objectContaining({ kind: "execution", id: "9", sparkJobId: "5", value: replacement }),
	]));
	expect(await stored(`plans:${rid}`)).toBeUndefined();
	await post(`/resources/${rid}/reserved`, { cores: 3, timestamp: 1000 });
	await post(`/resources/${job}/released`, { timestamp: 3000 });
	expect((await call(`/resources/${rid}`, "GET")).data.scheduledCoreSec).toBe(6);
	await post(`/resources/${rid}/reserved`, { cores: 9, timestamp: 4000 });
	await post(`/resources/${job}/released`, { timestamp: 5000, scheduledCoreSec: 2 });
	expect((await call(`/resources/${job}`, "GET")).data.scheduledCoreSec).toBe(8);
	await post(`/spark-module/${module}/executors`, 5);
	await post(`/spark-module/${module}/executors`, 0);
	expect((await stored(`module:${module}`)).executorCount).toBe(0);
	await post(`/transactions/register/${rid}`, ["old"]);
	await post(`/transactions/register/${job}`, ["new"]);
	expect((await stored(`job:${job}`)).transactions).toEqual(["new"]);
	expect((await call(`/${rid}`, "GET")).data.jobGroupMetadata.transactions).toEqual(["new"]);
	expect((await call(`/resources/${job}-missing`, "GET")).status).toBe(404);
});

test("event offsets increment atomically", async () => {
	const before = (await stored("eventOffset"))?.offset ?? 0;
	await post("/offset/3");
	await Promise.all([post("/offset/2"), post("/offset/4")]);
	expect((await stored("eventOffset")).offset).toBe(before + 9);
	expect((await call("/offset/no", "POST")).status).toBe(400);
});

test("RDD and queryplan graphs persist by job and enumerate their ids", async () => {
	for (const [putPath, listPath, expected] of [
		["/graph/rdd/graph-job/3", "/graph/sparkJobId/graph-job", {sparkJobIds:[3]}],
		["/graph/queryplan/graph-job/8", "/graph/queryplan/sparkExecutionId/graph-job", {sparkExecutionIds:[8]}],
	] as const) {
		const graph = {nodes:[{id:1, name:"Scan"}], edges:[]};
		expect((await call(putPath, "PUT", graph)).status).toBe(204);
		expect((await call(putPath, "GET")).data).toEqual(graph);
		expect((await call(listPath, "GET")).data).toEqual(expected);
		const replacement = {nodes:[{id:2, name:"Aggregate"}], edges:[]};
		expect((await call(putPath, "PUT", replacement)).status).toBe(204);
		expect((await call(putPath, "GET")).data).toEqual(replacement);
	}
	expect((await call("/graph/sparkJobId/other-job", "GET")).data).toEqual({sparkJobIds:[]});
	for (const kind of ["rdd", "queryplan"]) {
		for (const id of ["not-an-id", "-1", "1.5", "9007199254740992"]) {
			const path = `/graph/${kind}/graph-job/${id}`;
			expect((await call(path, "PUT", {nodes:[]})).status).toBe(400);
			expect((await call(path, "GET")).status).toBe(400);
		}
	}
});

test("all queryplan versions retain typed plans and filter execution and job ids", async () => {
	const optimized = {queryString:"Project [id]", sparkJobId:3};
	expect((await call("/queryplan/plan-job/3/OPTIMIZED", "PUT", optimized)).status).toBe(204);
	expect((await call("/queryplan/plan-job/3/OPTIMIZED", "GET")).data).toEqual(optimized);
	expect((await call("/queryplan/sparkJobId/plan-job/OPTIMIZED", "GET")).data).toEqual({sparkJobIds:[3]});
	expect((await call("/queryplan/sparkJobId/plan-job/PHYSICAL", "GET")).data).toEqual({sparkJobIds:[]});
	expect((await call("/queryplan/v2/plan-job/9/3/OPTIMIZED", "PUT", optimized)).status).toBe(204);
	expect((await call("/queryplan/v2/plan-job/9/OPTIMIZED", "GET")).data).toEqual(optimized);
	expect((await call("/queryplan/v2/sparkJobId/plan-job/OPTIMIZED", "GET")).data).toEqual({sparkExecutionIds:[9]});
	const plans = {OPTIMIZED:{queryString:"Aggregate [count(*)]"}, PHYSICAL:{queryString:"HashAggregate"}};
	expect((await call("/queryplan/v3/plan-job/10", "PUT", plans)).status).toBe(204);
	expect((await call("/queryplan/v3/plan-job/10", "GET")).data).toEqual(plans);
	expect((await call("/queryplan/v2/plan-job/10/OPTIMIZED", "GET")).data).toEqual(plans.OPTIMIZED);
	expect((await call("/queryplan/v3/plan-job/9", "GET")).data).toEqual({OPTIMIZED:optimized});
	expect((await call("/queryplan/v2/sparkJobId/plan-job/OPTIMIZED", "GET")).data).toEqual({sparkExecutionIds:[9,10]});
	expect((await call("/queryplan/plan-job/3/PHYSICAL", "GET")).status).toBe(404);
	expect((await call("/queryplan/plan-job/not-an-id/OPTIMIZED", "PUT", optimized)).status).toBe(400);
	expect((await call("/queryplan/v2/plan-job/9/not-an-id/OPTIMIZED", "PUT", optimized)).status).toBe(400);
	expect((await call("/queryplan/v3/plan-job/not-an-id", "GET")).status).toBe(400);
});

test("query plan replacements are isolated by job, execution and type", async () => {
	const job = `plan-isolation-${crypto.randomUUID()}`;
	const first = { queryString: "scan" };
	const replacement = { queryString: "aggregate" };
	const physical = { queryString: "physical" };
	expect((await call(`/queryplan/${job}/2/OPTIMIZED`, "PUT", first)).status).toBe(204);
	expect((await call(`/queryplan/v2/${job}/8/2/OPTIMIZED`, "PUT", first)).status).toBe(204);
	expect((await call(`/queryplan/v2/${job}/8/2/PHYSICAL`, "PUT", physical)).status).toBe(204);
	expect((await call(`/queryplan/v2/${job}/8/3/OPTIMIZED`, "PUT", replacement)).status).toBe(204);
	expect((await call(`/queryplan/v2/${job}/8/OPTIMIZED`, "GET")).data).toEqual(replacement);
	expect((await call(`/queryplan/v3/${job}/8`, "GET")).data).toEqual({ OPTIMIZED: replacement, PHYSICAL: physical });
	expect((await call(`/queryplan/v3/${job}/8`, "PUT", { ANALYZED: { queryString: "analyzed" } })).status).toBe(204);
	expect((await call(`/queryplan/v3/${job}/8`, "GET")).data).toEqual({ OPTIMIZED: replacement, PHYSICAL: physical, ANALYZED: { queryString: "analyzed" } });
	expect((await call(`/queryplan/${job}/2/OPTIMIZED`, "GET")).data).toEqual(first);
	expect((await call(`/queryplan/sparkJobId/${job}/OPTIMIZED`, "GET")).data).toEqual({ sparkJobIds: [2] });
	expect((await call(`/queryplan/v2/sparkJobId/${job}/PHYSICAL`, "GET")).data).toEqual({ sparkExecutionIds: [8] });
	expect((await call(`/queryplan/v2/sparkJobId/${job}-other/PHYSICAL`, "GET")).data).toEqual({ sparkExecutionIds: [] });
	expect(await stored(`plans:${job}`)).toHaveLength(4);
});

test("full job RIDs share persisted state with locators without mixing attempts", async () => {
	const locator = `reporter-alias-${crypto.randomUUID()}`;
	const rid = `ri.foundry.main.job.${locator}`;
	await post(`/metadata/${rid}`, {jobId:rid, resourceChannel:"batch"});
	await post(`/jobs/${rid}/start`, {timestamp:100});
	await Promise.all([
		post(`/envSettings/${locator}`, {sparkVersion:"3.5"}),
		post(`/jobs/${rid}/dependencies`, [{name:"local-library", version:"2"}]),
		post(`/incremental-resolution/${locator}`, {incremental:false}),
		post(`/alias-module/${rid}/0/0`, stage("RUNNING", 2)),
		post(`/alias-module/${locator}/1/0`, stage("SUCCEEDED", 4)),
	]);
	const persisted = await stored(`job:${locator}`);
	expect(persisted).toMatchObject({
		metadata:{jobId:rid, resourceChannel:"batch"},
		envSettings:{sparkVersion:"3.5"},
		dependencies:[{name:"local-library", version:"2"}],
		incrementalResolution:{incremental:false},
		started:{timestamp:100},
	});
	expect(Object.keys(persisted.stages)).toEqual(["0", "1"]);
	expect((await call(`/${rid}/progress`, "GET")).data.stageProgress).toEqual(persisted.stages);
	expect((await call(`/${locator}`, "GET")).data.jobGroupProgress.isProgressComplete).toBe(false);
	await post(`/job/${rid}/finished`);
	expect((await call(`/${locator}`, "GET")).data.jobGroupProgress.isProgressComplete).toBe(true);
	await post(`/jobs/${rid}.1/start`, {timestamp:200});
	expect((await call(`/${locator}.1`, "GET")).data.jobGroupProgress).toEqual({isProgressComplete:false, stageProgress:{}});
	expect((await call(`/${locator}`, "GET")).data.jobGroupProgress.isProgressComplete).toBe(true);
});

test("concurrent job and module updates preserve independent fields in postgres", async () => {
	const job = `concurrent-${crypto.randomUUID()}`;
	const module = `module-${crypto.randomUUID()}`;
	await Promise.all([
		post(`/module`, {rid:module, version:"1"}),
		post(`/module/${module}`, 6),
		post(`/spark-module/${module}/executors`, 12),
		post(`/module/job/${job}`, module),
		post(`/metadata/${job}`, {resourceChannel:"scheduled"}),
		post(`/envSettings/${job}`, {sparkVersion:"3.5"}),
		post(`/jobs/${job}/dependencies`, [{name:"delta", version:"3"}]),
		post(`/incremental-resolution/${job}`, {previousJobId:"previous"}),
	]);
	expect(await stored(`module:${module}`)).toMatchObject({rid:module, version:"1", maxJobConcurrency:6, executorCount:12});
	expect(await stored(`job:${job}`)).toMatchObject({moduleId:module, metadata:{resourceChannel:"scheduled"}, envSettings:{sparkVersion:"3.5"}, dependencies:[{name:"delta", version:"3"}], incrementalResolution:{previousJobId:"previous"}});
	expect((await call(`/module/job/${job}`, "GET")).data).toMatchObject({version:"1", maxJobConcurrency:6, executorCount:12});
});

test("graph collections deduplicate and sort IDs while separating jobs and graph kinds", async () => {
	const job = `graph-isolation-${crypto.randomUUID()}`;
	const graph = {nodes:[{id:1, name:"Local scan"}], edges:[]};
	for (const id of [12, 2, 12]) {
		expect((await call(`/graph/rdd/${job}/${id}`, "PUT", graph)).status).toBe(204);
	}
	expect((await call(`/graph/queryplan/${job}/6`, "PUT", graph)).status).toBe(204);
	expect((await call(`/graph/rdd/${job}-other/7`, "PUT", graph)).status).toBe(204);
	expect((await call(`/graph/sparkJobId/${job}`, "GET")).data).toEqual({sparkJobIds:[2,12]});
	expect((await call(`/graph/queryplan/sparkExecutionId/${job}`, "GET")).data).toEqual({sparkExecutionIds:[6]});
	expect((await call(`/graph/sparkJobId/${job}-other`, "GET")).data).toEqual({sparkJobIds:[7]});
	expect((await call(`/graph/rdd/${job}/6`, "GET")).status).toBe(404);
	expect((await call(`/graph/queryplan/${job}/12`, "GET")).status).toBe(404);
});

test("seeded build fallback and availability remain available", async () => {
	const result = await call("/batch", "POST", ["flights-seed", "flights-seed.1", "no-such-job"]);
	expect(result.data["flights-seed"].jobGroupMetadata.jobId).toBe("ri.foundry.main.job.flights-seed");
	expect(result.data["flights-seed.1"].jobGroupProgress.isProgressComplete).toBe(true);
	expect(result.data["no-such-job"]).toBeUndefined();
	expect((await call("/progress/jobs/batch", "POST", {jobs:[]})).data).toEqual({});
	expect((await call("/log-stream-availability/flights-seed", "GET")).data).toBe("AVAILABLE");
	expect((await call("/log-stream-availability/no-such-job", "GET")).data).toBe("UNAVAILABLE");
	await post("/module/job/logging-job", "module-logging");
	expect((await call("/log-stream-availability/logging-job", "GET")).data).toBe("AVAILABLE");
	expect((await call("/log-stream-availability/another-job", "GET")).data).toBe("UNAVAILABLE");
});
