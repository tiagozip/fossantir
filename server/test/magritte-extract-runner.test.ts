import { afterAll, beforeAll, expect, test } from "bun:test";
import { type ConnectorKind, registerKind } from "../lib/connectors";
import { previewRows } from "../lib/dataset-rows";
import { schemaOf } from "../lib/store";
import svc from "../services/magritte-coordinator";

const prefix = "/magritte-coordinator/api";

const call = async (method: string, path: string, payload?: unknown) => {
	const url = new URL(`http://localhost${prefix}${path}`);
	const response = await svc.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => payload,
	});
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return { status: response.status, body: JSON.parse(await response.text()) };
};

let csv = "id,name\n1,alpha\n2,beta\n";
let server: ReturnType<typeof Bun.serve>;
let release: () => void = () => {};

beforeAll(() => {
	process.env.FOSSANTIR_CONNECTOR_ALLOW_PRIVATE = "1";
	server = Bun.serve({
		port: 6417,
		fetch: (request) =>
			new URL(request.url).pathname === "/rows.csv"
				? new Response(csv)
				: new Response("nope", { status: 500 }),
	});
	registerKind({
		id: "slow-test" as ConnectorKind["id"],
		name: "slow test",
		description: "waits until released",
		configFields: [],
		pull: async () => {
			await new Promise<void>((resolve) => {
				release = resolve;
			});
			return [{ id: 1 }];
		},
	});
});

afterAll(() => {
	delete process.env.FOSSANTIR_CONNECTOR_ALLOW_PRIVATE;
	server.stop(true);
});

test("inline rows extract snapshots then appends only new rows by cursor", async () => {
	const rid = "ri.magritte.main.extract.inline-test";
	const configured = await call("POST", `/extract-store/extract/${rid}/runner`, {
		name: "inline test",
		kind: "inline-rows",
		mode: "append",
		cursorColumn: "id",
		config: {
			rows: [
				{ id: 1, name: "a" },
				{ id: 2, name: "b" },
			],
		},
	});
	expect(configured.status).toBe(200);
	const datasetRid = configured.body.datasetRid as string;

	const first = await call("POST", `/extract-store/extract/${rid}/run`, {
		wait: true,
	});
	expect(first.body.status).toBe("SUCCEEDED");
	expect(first.body.rowCount).toBe(2);
	expect(first.body.fileCount).toBe(1);
	expect(first.body.cursor).toBe("2");
	expect((await previewRows(datasetRid, 10)).rows).toEqual([
		["1", "a"],
		["2", "b"],
	]);

	const idle = await call("POST", `/extract-store/extract/${rid}/run`, {
		wait: true,
	});
	expect(idle.body.status).toBe("SUCCEEDED");
	expect(idle.body.rowCount).toBe(0);
	expect(idle.body.transactionRid).toBeNull();

	await call("POST", `/extract-store/extract/${rid}/runner`, {
		kind: "inline-rows",
		mode: "append",
		cursorColumn: "id",
		config: {
			rows: [
				{ id: 1, name: "a" },
				{ id: 2, name: "b" },
				{ id: 3, name: "c" },
			],
		},
	});
	await call("POST", `/extract-store/extract/${rid}/run`, { wait: true });
	const rerun = await call("POST", `/extract-store/extract/${rid}/run`, {
		wait: true,
	});
	expect(rerun.body.rowCount).toBe(0);
	const rows = (await previewRows(datasetRid, 10)).rows;
	expect(rows.length).toBe(3);

	const history = await call("GET", `/extract-store/extract/${rid}/runs`);
	expect(history.body.length).toBe(4);
	expect(history.body[0].logs).toBeUndefined();
	const status = await call("GET", `/extract-store/extract/${rid}/status`);
	expect(status.body.runId).toBe(rerun.body.runId);
});

test("append without a cursor skips rows already extracted", async () => {
	const rid = "ri.magritte.main.extract.offset-test";
	const setup = await call("POST", `/extract-store/extract/${rid}/runner`, {
		name: "offset test",
		kind: "inline-rows",
		mode: "append",
		config: { rows: [{ v: 1 }, { v: 2 }] },
	});
	await call("POST", `/extract-store/extract/${rid}/run`, { wait: true });
	const state = await call("POST", `/extract-store/extract/${rid}/run`, {
		wait: true,
	});
	expect(state.body.rowCount).toBe(0);
	expect((await previewRows(setup.body.datasetRid, 10)).rows.length).toBe(2);
});

test("csv-url extract reruns incrementally and grows the schema", async () => {
	const rid = "ri.magritte.main.extract.csv-test";
	const setup = await call("POST", `/extract-store/extract/${rid}/runner`, {
		name: "csv test",
		kind: "csv-url",
		mode: "append",
		cursorColumn: "id",
		config: { url: "http://127.0.0.1:6417/rows.csv" },
	});
	const datasetRid = setup.body.datasetRid as string;
	const first = await call("POST", `/extract-store/extract/${rid}/run`, {
		wait: true,
	});
	expect(first.body.rowCount).toBe(2);
	expect(schemaOf(datasetRid)?.fields.map((f) => f.name)).toEqual([
		"id",
		"name",
	]);
	csv = "id,name\n1,alpha\n2,beta\n3,gamma\n4,delta\n";
	const second = await call("POST", `/extract-store/extract/${rid}/run`, {
		wait: true,
	});
	expect(second.body.status).toBe("SUCCEEDED");
	expect(second.body.rowCount).toBe(2);
	expect((await previewRows(datasetRid, 10)).rows).toEqual([
		["1", "alpha"],
		["2", "beta"],
		["3", "gamma"],
		["4", "delta"],
	]);
});

test("snapshot mode replaces the dataset content on each run", async () => {
	const rid = "ri.magritte.main.extract.snapshot-test";
	const setup = await call("POST", `/extract-store/extract/${rid}/runner`, {
		name: "snapshot test",
		kind: "inline-rows",
		config: { rows: [{ k: "x" }, { k: "y" }] },
	});
	await call("POST", `/extract-store/extract/${rid}/run`, { wait: true });
	await call("POST", `/extract-store/extract/${rid}/runner`, {
		kind: "inline-rows",
		config: { rows: [{ k: "z" }] },
	});
	await call("POST", `/extract-store/extract/${rid}/run`, { wait: true });
	expect((await previewRows(setup.body.datasetRid, 10)).rows).toEqual([["z"]]);
});

test("a failing source produces a FAILED run with the log", async () => {
	const rid = "ri.magritte.main.extract.failing-test";
	const setup = await call("POST", `/extract-store/extract/${rid}/runner`, {
		name: "failing test",
		kind: "csv-url",
		config: { url: "http://127.0.0.1:6417/missing.csv" },
	});
	const run = await call("POST", `/extract-store/extract/${rid}/run`, {
		wait: true,
	});
	expect(run.body.status).toBe("FAILED");
	expect(run.body.error).toContain("500");
	expect(run.body.logs.some((line: string) => line.includes("run failed"))).toBe(
		true,
	);
	expect(run.body.transactionRid).toBeNull();
	expect(schemaOf(setup.body.datasetRid)).toBeUndefined();
	const fetched = await call("GET", `/extract-store/runs/${run.body.runId}`);
	expect(fetched.body.status).toBe("FAILED");
});

test("an unknown credential fails the run", async () => {
	const rid = "ri.magritte.main.extract.credential-test";
	await call("POST", `/extract-store/extract/${rid}/runner`, {
		name: "credential test",
		kind: "inline-rows",
		credentialId: "missing",
		config: { rows: [] },
	});
	const run = await call("POST", `/extract-store/extract/${rid}/run`, {
		wait: true,
	});
	expect(run.body.status).toBe("FAILED");
	expect(run.body.error).toContain("not found");
});

test("a run can be canceled before it commits", async () => {
	const rid = "ri.magritte.main.extract.cancel-test";
	const setup = await call("POST", `/extract-store/extract/${rid}/runner`, {
		name: "cancel test",
		kind: "slow-test",
		config: {},
	});
	const started = await call("POST", `/extract-store/extract/${rid}/run`, {});
	expect(started.body.status).toBe("RUNNING");
	const canceled = await call(
		"POST",
		`/extract-store/runs/${started.body.runId}/cancel`,
	);
	expect(canceled.status).toBe(200);
	release();
	await Bun.sleep(20);
	const final = await call("GET", `/extract-store/runs/${started.body.runId}`);
	expect(final.body.status).toBe("CANCELED");
	expect(schemaOf(setup.body.datasetRid)).toBeUndefined();
});

test("unknown runs and extracts return 404", async () => {
	expect((await call("GET", "/extract-store/runs/nope")).status).toBe(404);
	expect(
		(await call("POST", "/extract-store/extract/ri.nope/run", {})).status,
	).toBe(404);
});
