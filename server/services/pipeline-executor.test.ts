import { expect, test } from "bun:test";
import { buildRuns } from "../lib/build-runs";
import {
	branches,
	files,
	now,
	resources,
	schemas,
	transactions,
	txnsOf,
} from "../lib/store";
import { execute } from "../query/executor";
import { scan } from "../query/plan";
import { startRun } from "./build2";
import eddie from "./eddie";

const call = async (path: string, method = "GET", payload = {}) => {
	const url = new URL(`http://localhost/eddie/api${path}`);
	const response = await eddie.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => payload,
	});
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response.json();
};

const outputDataset = (name: string) => {
	const rid = `ri.foundry.main.dataset.${name}`;
	const ts = now();
	resources.push({
		rid,
		name,
		type: "dataset",
		parent: null,
		createdBy: "test",
		createdAt: ts,
		updatedAt: ts,
	});
	branches.push({
		id: "master",
		rid: `ri.foundry-catalog.main.branch.${name}-master`,
		datasetRid: rid,
		parentBranchId: null,
		createdAt: ts,
	});
	return rid;
};

const inputDataset = (
	name: string,
	branch: string,
	csv: string,
	fields: { name: string; type: string; nullable: boolean }[],
) => {
	const rid = `ri.foundry.main.dataset.${name}`;
	const ts = now();
	if (!resources.some((r) => r.rid === rid))
		resources.push({
			rid,
			name,
			type: "dataset",
			parent: null,
			createdBy: "test",
			createdAt: ts,
			updatedAt: ts,
		});
	branches.push({
		id: branch,
		rid: `ri.foundry-catalog.main.branch.${name}-${branch}`,
		datasetRid: rid,
		parentBranchId: branch === "master" ? null : "master",
		createdAt: ts,
	});
	const txn = `ri.foundry-catalog.main.transaction.${name}-${branch}-1`;
	transactions.push({
		rid: txn,
		datasetRid: rid,
		branchId: branch,
		status: "COMMITTED",
		type: "SNAPSHOT",
		startedAt: ts,
		closedAt: ts,
	});
	files.push({
		path: "data.csv",
		datasetRid: rid,
		transactionRid: txn,
		sizeBytes: Buffer.byteLength(csv),
		content: csv,
	});
	schemas.push({ datasetRid: rid, branchId: branch, fields });
	return { rid, transactionRid: txn };
};

const appendTo = (
	datasetRid: string,
	branch: string,
	name: string,
	csv: string,
) => {
	const ts = now();
	const txn = `ri.foundry-catalog.main.transaction.${name}`;
	transactions.push({
		rid: txn,
		datasetRid,
		branchId: branch,
		status: "COMMITTED",
		type: "APPEND",
		startedAt: ts,
		closedAt: ts,
	});
	files.push({
		path: `${name}.csv`,
		datasetRid,
		transactionRid: txn,
		sizeBytes: Buffer.byteLength(csv),
		content: csv,
	});
	return txn;
};

const pushGraph = async (snapshot: Record<string, unknown>) => {
	const created = await call(
		"/pipelines-v2/create-with-initial-display",
		"POST",
		{
			createRequest: { name: "Executor pipeline", parentFolder: "project" },
		},
	);
	await call(
		`/pipelines-v2/${created.pipeline.rid}/sandboxes/${created.initialSandbox.id}/push`,
		"POST",
		{ snapshot, message: "graph" },
	);
};

test("pipeline output build filters, selects and renames into a snapshot transaction", async () => {
	const output = outputDataset("executor_late_flights");
	await pushGraph({
		transforms: [
			{
				id: "late",
				type: "filter",
				input: "ri.foundry.main.dataset.flights",
				column: "delay_min",
				op: "gte",
				value: "10",
			},
			{
				id: "slim",
				type: "select",
				input: "late",
				columns: ["flight_id", "origin", "dest", "delay_min"],
			},
			{
				id: "named",
				type: "rename",
				input: "slim",
				renames: { dest: "destination" },
			},
		],
		targets: [{ datasetRid: output, input: "named" }],
	});
	const run = await startRun(output, "master");
	expect(run.status).toBe("SUCCEEDED");
	expect(run.transactionRid).toBeDefined();
	expect(buildRuns.some((item) => item.buildRid === run.buildRid)).toBe(true);
	const committed = txnsOf(output).filter((t) => t.status === "COMMITTED");
	expect(committed.map((t) => t.rid)).toContain(run.transactionRid);
	expect(committed.at(-1)?.type).toBe("SNAPSHOT");
	const result = await execute(scan(output));
	expect(result.columns.map((c) => c.name)).toEqual([
		"flight_id",
		"origin",
		"destination",
		"delay_min",
	]);
	expect(result.rows).toEqual([
		[1, "JFK", "LAX", 12],
		[3, "BOS", "SEA", 45],
	]);
});

test("pipeline build with an unknown column fails with the reason", async () => {
	const output = outputDataset("executor_broken");
	await pushGraph({
		transforms: [
			{
				id: "bad",
				type: "select",
				input: "ri.foundry.main.dataset.flights",
				columns: ["missing_column"],
			},
		],
		targets: [{ datasetRid: output, input: "bad" }],
	});
	const run = await startRun(output, "master");
	expect(run.status).toBe("FAILED");
	expect(run.error).toContain("unknown columns: missing_column");
	expect(run.transactionRid).toBeUndefined();
	expect(txnsOf(output)).toEqual([]);
});

test("build of a dataset without a pipeline keeps the seeded success path", async () => {
	const run = await startRun("ri.foundry.main.dataset.airports", "master");
	expect(run.status).toBe("SUCCEEDED");
	expect(run.transactionRid).toBeUndefined();
});

test("pipeline join writes both sides with unique column names", async () => {
	const output = outputDataset("executor_flights_with_city");
	await pushGraph({
		transforms: [
			{
				id: "joined",
				type: "join",
				left: "ri.foundry.main.dataset.flights",
				right: "ri.foundry.main.dataset.airports",
				on: [["origin", "code"]],
				joinType: "inner",
			},
			{
				id: "slim",
				type: "select",
				input: "joined",
				columns: ["flight_id", "origin", "city", "delay_min"],
			},
		],
		targets: [{ datasetRid: output, input: "slim" }],
	});
	const run = await startRun(output, "master");
	expect(run.error).toBeUndefined();
	expect(run.status).toBe("SUCCEEDED");
	const result = await execute(scan(output));
	expect(result.columns.map((c) => c.name)).toEqual([
		"flight_id",
		"origin",
		"city",
		"delay_min",
	]);
	expect(
		(result.rows as unknown[][]).map((row) => [row[1], row[2]]).sort(),
	).toEqual([
		["BOS", "Boston"],
		["JFK", "New York"],
		["SFO", "San Francisco"],
	]);
});

test("a join of two datasets that share a column name keeps both copies", async () => {
	const output = outputDataset("executor_dup_columns");
	const left = inputDataset(
		"executor_dup_left",
		"master",
		"id,label\n1,left-one\n2,left-two\n",
		[
			{ name: "id", type: "INTEGER", nullable: false },
			{ name: "label", type: "STRING", nullable: false },
		],
	);
	const right = inputDataset(
		"executor_dup_right",
		"master",
		"id,label\n1,right-one\n2,right-two\n",
		[
			{ name: "id", type: "INTEGER", nullable: false },
			{ name: "label", type: "STRING", nullable: false },
		],
	);
	await pushGraph({
		transforms: [
			{
				id: "joined",
				type: "join",
				left: left.rid,
				right: right.rid,
				on: [["id", "id"]],
			},
		],
		targets: [{ datasetRid: output, input: "joined" }],
	});
	const run = await startRun(output, "master");
	expect(run.error).toBeUndefined();
	expect(run.status).toBe("SUCCEEDED");
	const result = await execute(scan(output));
	expect(result.columns.map((c) => c.name)).toEqual([
		"id",
		"label",
		"id_right",
		"label_right",
	]);
	expect((result.rows as unknown[][]).map((row) => row[3]).sort()).toEqual([
		"right-one",
		"right-two",
	]);
});

test("append write mode commits only new input transactions", async () => {
	const source = inputDataset(
		"executor_append_source",
		"master",
		"id,value\n1,a\n2,b\n",
		[
			{ name: "id", type: "INTEGER", nullable: false },
			{ name: "value", type: "STRING", nullable: false },
		],
	);
	const output = outputDataset("executor_append_target");
	await pushGraph({
		transforms: [
			{
				id: "pass",
				type: "select",
				input: source.rid,
				columns: ["id", "value"],
			},
		],
		targets: [{ datasetRid: output, input: "pass", writeMode: "APPEND" }],
	});
	const first = await startRun(output, "master");
	expect(first.error).toBeUndefined();
	expect(txnsOf(output).at(-1)?.type).toBe("APPEND");
	expect((await execute(scan(output))).rows).toEqual([
		[1, "a"],
		[2, "b"],
	]);
	appendTo(source.rid, "master", "executor-append-2", "id,value\n3,c\n");
	const second = await startRun(output, "master");
	expect(second.error).toBeUndefined();
	const rows = (await execute(scan(output))).rows as unknown[][];
	expect(rows.map((row) => row[0]).sort()).toEqual([1, 2, 3]);
	expect(txnsOf(output).filter((t) => t.type === "APPEND").length).toBe(2);
});

test("update write mode replaces rows that share a primary key", async () => {
	const source = inputDataset(
		"executor_update_source",
		"master",
		"id,value\n1,a\n2,b\n",
		[
			{ name: "id", type: "INTEGER", nullable: false },
			{ name: "value", type: "STRING", nullable: false },
		],
	);
	const output = outputDataset("executor_update_target");
	await pushGraph({
		transforms: [
			{
				id: "pass",
				type: "select",
				input: source.rid,
				columns: ["id", "value"],
			},
		],
		targets: [
			{
				datasetRid: output,
				input: "pass",
				writeMode: "UPDATE",
				primaryKey: ["id"],
			},
		],
	});
	expect((await startRun(output, "master")).error).toBeUndefined();
	appendTo(source.rid, "master", "executor-update-2", "id,value\n2,b2\n4,d\n");
	const second = await startRun(output, "master");
	expect(second.error).toBeUndefined();
	expect(txnsOf(output).at(-1)?.type).toBe("UPDATE");
	const rows = (await execute(scan(output))).rows as unknown[][];
	expect([...rows].sort((a, b) => Number(a[0]) - Number(b[0]))).toEqual([
		[1, "a"],
		[2, "b2"],
		[4, "d"],
	]);
});

test("a build on a branch reads the input branch and falls back to master", async () => {
	const base = inputDataset(
		"executor_branch_source",
		"master",
		"id,value\n1,master\n",
		[
			{ name: "id", type: "INTEGER", nullable: false },
			{ name: "value", type: "STRING", nullable: false },
		],
	);
	const other = inputDataset(
		"executor_branch_other",
		"master",
		"id,note\n1,shared\n",
		[
			{ name: "id", type: "INTEGER", nullable: false },
			{ name: "note", type: "STRING", nullable: false },
		],
	);
	const ts = now();
	branches.push({
		id: "dev",
		rid: "ri.foundry-catalog.main.branch.executor_branch_source-dev",
		datasetRid: base.rid,
		parentBranchId: "master",
		createdAt: ts,
	});
	transactions.push({
		rid: "ri.foundry-catalog.main.transaction.executor_branch_source-dev-1",
		datasetRid: base.rid,
		branchId: "dev",
		status: "COMMITTED",
		type: "SNAPSHOT",
		startedAt: ts,
		closedAt: ts,
	});
	files.push({
		path: "data.csv",
		datasetRid: base.rid,
		transactionRid:
			"ri.foundry-catalog.main.transaction.executor_branch_source-dev-1",
		sizeBytes: 0,
		content: "id,value\n1,dev\n",
	});
	schemas.push({
		datasetRid: base.rid,
		branchId: "dev",
		fields: [
			{ name: "id", type: "INTEGER", nullable: false },
			{ name: "value", type: "STRING", nullable: false },
		],
	});
	const output = outputDataset("executor_branch_target");
	branches.push({
		id: "dev",
		rid: "ri.foundry-catalog.main.branch.executor_branch_target-dev",
		datasetRid: output,
		parentBranchId: "master",
		createdAt: ts,
	});
	await pushGraph({
		transforms: [
			{
				id: "joined",
				type: "join",
				left: base.rid,
				right: other.rid,
				on: [["id", "id"]],
			},
			{
				id: "slim",
				type: "select",
				input: "joined",
				columns: ["value", "note"],
			},
		],
		targets: [{ datasetRid: output, input: "slim" }],
	});
	expect((await startRun(output, "dev")).error).toBeUndefined();
	const dev = await execute(scan(output), { branchId: "dev" });
	expect(dev.rows).toEqual([["dev", "shared"]]);
	expect((await startRun(output, "master")).error).toBeUndefined();
	const master = await execute(scan(output));
	expect(master.rows).toEqual([["master", "shared"]]);
});

test("the executor keeps dates, timestamps and decimals and writes more than 10000 rows", async () => {
	const rows = Array.from(
		{ length: 12_000 },
		(_, i) =>
			`${i},2026-03-0${(i % 9) + 1},2026-03-01T04:05:06,${(i % 100) / 4},${i % 2 === 0}\n`,
	).join("");
	const source = inputDataset(
		"executor_types_source",
		"master",
		`id,day,moment,amount,flag\n${rows}`,
		[
			{ name: "id", type: "LONG", nullable: false },
			{ name: "day", type: "DATE", nullable: false },
			{ name: "moment", type: "TIMESTAMP", nullable: false },
			{ name: "amount", type: "DECIMAL", nullable: false },
			{ name: "flag", type: "BOOLEAN", nullable: false },
		],
	);
	const output = outputDataset("executor_types_target");
	await pushGraph({
		transforms: [
			{
				id: "pass",
				type: "select",
				input: source.rid,
				columns: ["id", "day", "moment", "amount", "flag"],
			},
		],
		targets: [{ datasetRid: output, input: "pass" }],
	});
	const run = await startRun(output, "master");
	expect(run.error).toBeUndefined();
	const written = (await execute(scan(output), { maxRows: 0 })).rows;
	expect(written.length).toBe(12_000);
	const schema = schemas.find(
		(s) => s.datasetRid === output && s.branchId === "master",
	);
	expect(schema?.fields.map((f) => f.type)).toEqual([
		"LONG",
		"DATE",
		"TIMESTAMP",
		"DOUBLE",
		"BOOLEAN",
	]);
});

test("publishing a branch builds its outputs on that branch and set-published only builds new ones", async () => {
	const output = outputDataset("executor_published");
	const created = await call(
		"/pipelines-v2/create-with-initial-display",
		"POST",
		{ createRequest: { name: "Publish pipeline", parentFolder: "project" } },
	);
	const rid = created.pipeline.rid;
	const mainId = created.initialSandbox.id;
	const graph = (min: string) => ({
		transforms: [
			{
				id: "late",
				type: "filter",
				input: "ri.foundry.main.dataset.flights",
				column: "delay_min",
				op: "gte",
				value: min,
			},
		],
		targets: [{ datasetRid: output, input: "late" }],
	});
	await call(`/pipelines-v2/${rid}/sandboxes/${mainId}/push`, "POST", {
		snapshot: graph("10"),
		message: "main",
	});
	const feature = await call(`/pipelines-v2/${rid}/sandboxes/create-v3`, "POST", {
		name: "Feature Branch",
		fromSandbox: mainId,
	});
	const featureId = feature.sandbox.id;
	await call(`/pipelines-v2/${rid}/sandboxes/${featureId}/push`, "POST", {
		snapshot: graph("40"),
		message: "stricter",
	});
	const before = buildRuns.length;
	await call(`/pipelines-v2/${rid}/sandboxes/publish/${featureId}`, "POST");
	const runs = buildRuns.slice(before);
	expect(runs).toHaveLength(1);
	expect(runs[0].datasetRid).toBe(output);
	expect(runs[0].branch).toBe("feature-branch");
	expect(runs[0].status).toBe("SUCCEEDED");
	expect(
		txnsOf(output).filter(
			(t) => t.status === "COMMITTED" && t.branchId === "feature-branch",
		),
	).toHaveLength(1);
	expect(
		(await call(`/pipelines-v2/${rid}`)).pipeline.publishedSandboxes,
	).toContain(featureId);
	await call(`/pipelines-v2/${rid}/sandboxes/publish/${featureId}`, "POST");
	await call(`/pipelines-v2/${rid}/sandboxes/set-published`, "POST", {
		sandboxIds: [mainId, featureId],
	});
	expect(buildRuns.length).toBe(before + 1);
	await call(`/pipelines-v2/${rid}/sandboxes/set-published`, "POST", {
		sandboxIds: [featureId],
	});
	expect(buildRuns.length).toBe(before + 1);
	await call(`/pipelines-v2/${rid}/sandboxes/set-published`, "POST", {
		sandboxIds: [featureId, mainId],
	});
	const mainRuns = buildRuns.slice(before + 1);
	expect(mainRuns).toHaveLength(1);
	expect(mainRuns[0].branch).toBe("master");
	const result = await execute(scan(output));
	expect(result.rows.map((row) => row[0])).toEqual([1, 3]);
});
