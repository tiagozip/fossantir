import { expect, setDefaultTimeout, test } from "bun:test";
import { commitToBranch } from "../lib/code-repo";
import {
	branches,
	files,
	resources,
	schemas,
	transactions,
} from "../lib/store";
import { runCodeTransform } from "../lib/transform-runner";
import { execute } from "../query/executor";
import { scan } from "../query/plan";
import { buildHooks, runPipelineBuild } from "../services/pipeline-executor";
import "../services/code-transform-build";

setDefaultTimeout(60000);
const hasPython = Bun.spawnSync(["python3", "--version"]).exitCode === 0;
const suffix = crypto.randomUUID().slice(0, 8);
const stamp = "2026-01-01T00:00:00.000Z";

const makeDataset = (
	rid: string,
	name: string,
	fields: { name: string; type: string }[],
	csv?: string,
) => {
	resources.push({
		rid,
		name,
		type: "dataset",
		parent: null,
		createdBy: "test",
		createdAt: stamp,
		updatedAt: stamp,
	});
	branches.push({
		id: "master",
		rid: `ri.foundry-catalog.main.branch.${rid}`,
		datasetRid: rid,
		parentBranchId: null,
		createdAt: stamp,
	});
	schemas.push({
		datasetRid: rid,
		branchId: "master",
		fields: fields.map((f) => ({ ...f, nullable: false })),
	});
	if (!csv) return;
	const txn = `ri.foundry-catalog.main.transaction.${rid}`;
	transactions.push({
		rid: txn,
		datasetRid: rid,
		branchId: "master",
		status: "COMMITTED",
		type: "SNAPSHOT",
		startedAt: stamp,
		closedAt: stamp,
	});
	files.push({
		path: "data.csv",
		datasetRid: rid,
		transactionRid: txn,
		sizeBytes: csv.length,
		content: csv,
	});
};

const rowsOf = async (rid: string) => {
	const result = await execute(scan(rid), { maxRows: 0 });
	return result.rows.map((row) =>
		Object.fromEntries(
			result.columns.map((c, index) => [c.name, (row as unknown[])[index]]),
		),
	);
};

const customers = `ri.foundry.main.dataset.ctr-customers-${suffix}`;
const orders = `ri.foundry.main.dataset.ctr-orders-${suffix}`;
const joined = `ri.foundry.main.dataset.ctr-joined-${suffix}`;
const broken = `ri.foundry.main.dataset.ctr-broken-${suffix}`;
const byPath = `ri.foundry.main.dataset.ctr-bypath-${suffix}`;
const repo = `ri.stemma.main.repository.ctr-${suffix}`;

const joinSource = `from transforms.api import transform_df, Input, Output
from pyspark.sql import functions as F


@transform_df(
    Output("${joined}"),
    customers=Input("${customers}"),
    orders=Input("${orders}"),
)
def compute(customers, orders):
    merged = orders.join(customers, on="customer_id", how="inner")
    big = merged.filter(F.col("amount") > 10)
    return big.withColumn("amount_x2", F.col("amount") * 2).select(
        "order_id", "name", "amount", "amount_x2"
    ).orderBy("order_id")
`;

const brokenSource = `from transforms.api import transform, Input, Output


@transform(out=Output("${broken}"), src=Input("${orders}"))
def compute(out, src):
    rows = src.dataframe()
    out.write_dataframe([{"x": 1 / (len(rows) - len(rows))}])
`;

const pathSource = `from transforms.api import transform_df, Input, Output


@transform_df(Output("/ctr-bypath-${suffix}"), source=Input("/ctr-orders-${suffix}"))
def compute(source):
    return source.groupBy("customer_id").agg({"amount": "sum"})
`;

makeDataset(
	customers,
	`ctr-customers-${suffix}`,
	[
		{ name: "customer_id", type: "INTEGER" },
		{ name: "name", type: "STRING" },
	],
	"customer_id,name\n1,ada\n2,grace\n3,linus\n",
);
makeDataset(
	orders,
	`ctr-orders-${suffix}`,
	[
		{ name: "order_id", type: "INTEGER" },
		{ name: "customer_id", type: "INTEGER" },
		{ name: "amount", type: "DOUBLE" },
	],
	"order_id,customer_id,amount\n10,1,5.5\n11,1,20\n12,2,15.25\n13,9,99\n",
);
makeDataset(joined, `ctr-joined-${suffix}`, []);
makeDataset(broken, `ctr-broken-${suffix}`, []);
makeDataset(byPath, `ctr-bypath-${suffix}`, []);
resources.push({
	rid: repo,
	name: `ctr-repo-${suffix}`,
	type: "code-repository",
	parent: null,
	createdBy: "test",
	createdAt: stamp,
	updatedAt: stamp,
});
await commitToBranch(
	repo,
	"master",
	"add transforms",
	new Map([
		["transforms-python/src/app/join.py", joinSource],
		["transforms-python/src/app/broken.py", brokenSource],
		["transforms-python/src/app/bypath.py", pathSource],
		["README.md", "docs"],
	]),
);

test.skipIf(!hasPython)("joins two datasets and commits the output", async () => {
	const { transactionRid, columns } = await runCodeTransform(
		repo,
		"master",
		joined,
	);
	expect(transactionRid).toStartWith("ri.foundry-catalog.main.transaction.");
	expect(columns).toEqual(["order_id", "name", "amount", "amount_x2"]);
	expect(await rowsOf(joined)).toEqual([
		{ order_id: "11", name: "ada", amount: 20, amount_x2: 40 },
		{ order_id: "12", name: "grace", amount: 15.25, amount_x2: 30.5 },
	]);
	const schema = schemas.find((s) => s.datasetRid === joined);
	expect(schema?.fields.map((f) => f.type)).toEqual([
		"LONG",
		"STRING",
		"DOUBLE",
		"DOUBLE",
	]);
});

test.skipIf(!hasPython)("resolves inputs and outputs by compass path", async () => {
	await runCodeTransform(repo, "master", byPath);
	const rows = await rowsOf(byPath);
	expect(rows).toHaveLength(3);
	expect(rows.find((r) => String(r.customer_id) === "1")?.["sum(amount)"]).toBe(25.5);
});

test.skipIf(!hasPython)("a failing transform reports the python traceback", async () => {
	const before = transactions.length;
	const error = await runCodeTransform(repo, "master", broken).catch(
		(e: Error) => e,
	);
	expect(error).toBeInstanceOf(Error);
	const message = (error as Error).message;
	expect(message).toContain("Traceback (most recent call last)");
	expect(message).toContain("ZeroDivisionError");
	expect(message).toContain("broken.py");
	expect(transactions.length).toBe(before);
});

test.skipIf(!hasPython)("a timed out transform is killed", async () => {
	const slow = `ri.foundry.main.dataset.ctr-slow-${suffix}`;
	makeDataset(slow, `ctr-slow-${suffix}`, []);
	await commitToBranch(
		repo,
		"slow",
		"slow",
		new Map([
			[
				"transforms-python/src/app/slow.py",
				`import time
from transforms.api import transform_df, Output


@transform_df(Output("${slow}"))
def compute():
    time.sleep(30)
`,
			],
		]),
	);
	branches.push({
		id: "slow",
		rid: `ri.foundry-catalog.main.branch.slow-${suffix}`,
		datasetRid: slow,
		parentBranchId: null,
		createdAt: stamp,
	});
	process.env.FOSSANTIR_TRANSFORM_TIMEOUT_MS = "800";
	try {
		const error = await runCodeTransform(repo, "slow", slow).catch(
			(e: Error) => e,
		);
		expect((error as Error).message).toContain("SIGKILL");
	} finally {
		delete process.env.FOSSANTIR_TRANSFORM_TIMEOUT_MS;
	}
});

test("rejects an output with no transform", async () => {
	const error = await runCodeTransform(repo, "master", customers).catch(
		(e: Error) => e,
	);
	expect((error as Error).message).toContain("no transform writes");
});

test.skipIf(!hasPython)("registers a build hook that runs the transform", async () => {
	expect(buildHooks.length).toBeGreaterThan(0);
	const before = transactions.filter((t) => t.datasetRid === joined).length;
	for (const hook of buildHooks) await hook(joined, "master");
	expect(transactions.filter((t) => t.datasetRid === joined).length).toBe(
		before + 1,
	);
	const built = await runPipelineBuild(joined, "master");
	const after = transactions.filter((t) => t.datasetRid === joined);
	expect(after.length).toBe(before + 2);
	expect(built?.transactionRid).toBe(after.at(-1)?.rid);
});

test.skipIf(!hasPython)("startRun builds a repo output with no pipeline graph", async () => {
	const { startRun } = await import("../services/build2");
	const run = await startRun(joined, "master");
	expect(run.status).toBe("SUCCEEDED");
	expect(run.transactionRid).toBe(
		transactions.filter((t) => t.datasetRid === joined).at(-1)?.rid,
	);
});

test.skipIf(!hasPython)("a dataset written by a pipeline and a repo gets one snapshot from the repo", async () => {
	const { default: eddie } = await import("../services/eddie");
	const call = async (path: string, payload: unknown) => {
		const url = new URL(`http://localhost/eddie/api${path}`);
		const response = await eddie.handle({
			req: new Request(url, { method: "POST" }),
			url,
			path: url.pathname,
			method: "POST",
			body: async () => payload,
		});
		return response?.json();
	};
	const created = await call("/pipelines-v2/create-with-initial-display", {
		createRequest: { name: `ctr-both-${suffix}`, parentFolder: "project" },
	});
	await call(
		`/pipelines-v2/${created.pipeline.rid}/sandboxes/${created.initialSandbox.id}/push`,
		{
			snapshot: {
				transforms: [{ id: "all", type: "select", input: orders, columns: ["order_id"] }],
				targets: [{ datasetRid: joined, input: "all" }],
			},
			message: "graph",
		},
	);
	const before = transactions.filter((t) => t.datasetRid === joined).length;
	const built = await runPipelineBuild(joined, "master");
	const after = transactions.filter((t) => t.datasetRid === joined);
	expect(after.length).toBe(before + 1);
	expect(built?.transactionRid).toBe(after.at(-1)?.rid);
	expect((await rowsOf(joined)).map((row) => Object.keys(row))[0]).toEqual([
		"order_id",
		"name",
		"amount",
		"amount_x2",
	]);
});

test.skipIf(!hasPython)("runs on a remote provider and stages big inputs behind signed urls", async () => {
	const { setWorkloadProvider, listJobs } = await import("../lib/compute");
	const { fakeModal } = await import("./compute-fake-modal");
	const compute = (await import("../services/compute")).default;
	const server = Bun.serve({
		port: 0,
		fetch: async (req) => {
			const url = new URL(req.url);
			const response = await compute.handle({
				url,
				path: url.pathname,
				method: req.method,
				req,
				body: async () => undefined,
			});
			return response ?? new Response("not found", { status: 404 });
		},
	});
	process.env.FOSSANTIR_PUBLIC_URL = `http://127.0.0.1:${server.port}`;
	process.env.FOSSANTIR_COMPUTE_INLINE_BYTES = "10";
	process.env.FOSSANTIR_COMPUTE_POLL_MS = "10";
	const modal = fakeModal();
	await setWorkloadProvider("transforms", "modal");
	try {
		const { columns } = await runCodeTransform(repo, "master", joined);
		expect(columns).toEqual(["order_id", "name", "amount", "amount_x2"]);
		expect((await rowsOf(joined)).map((row) => row.amount_x2)).toEqual([40, 30.5]);
		const [wire] = [...modal.jobs.values()].map((entry) => entry.job);
		expect(wire.inputs.length).toBeGreaterThan(0);
		expect(wire.inputs[0].url).toStartWith(`http://127.0.0.1:${server.port}/compute/api/io/`);
		const [job] = await listJobs();
		expect(job.provider).toBe("modal");
		expect(job.workload).toBe("transforms");
		const error = await runCodeTransform(repo, "master", broken).catch((e: Error) => e);
		expect((error as Error).message).toContain("ZeroDivisionError");
	} finally {
		await setWorkloadProvider("transforms", "local");
		modal.restore();
		delete process.env.FOSSANTIR_PUBLIC_URL;
		delete process.env.FOSSANTIR_COMPUTE_INLINE_BYTES;
		server.stop(true);
	}
});

test.skipIf(!hasPython)("installs the repo requirements before running a transform", async () => {
	const withDeps = `ri.foundry.main.dataset.ctr-deps-${suffix}`;
	makeDataset(withDeps, `ctr-deps-${suffix}`, []);
	branches.push({
		id: "deps",
		rid: `ri.foundry-catalog.main.branch.deps-${suffix}`,
		datasetRid: withDeps,
		parentBranchId: null,
		createdAt: stamp,
	});
	await commitToBranch(
		repo,
		"deps",
		"deps",
		new Map([
			["transforms-python/requirements.txt", "# pinned\nsix==1.16.0\n"],
			[
				"transforms-python/src/app/deps.py",
				`import six
from transforms.api import transform_df, Input, Output
from pyspark.sql import functions as F


@transform_df(Output("${withDeps}"), source=Input("${orders}"))
def compute(source):
    return source.withColumn("version", F.lit(six.__version__)).select("order_id", "version")
`,
			],
		]),
	);
	const { transformRequirements } = await import("../lib/transform-runner");
	const { filesAt } = await import("../lib/code-repo");
	expect(transformRequirements(filesAt(repo, "deps"))).toEqual(["six==1.16.0"]);
	const { listJobs } = await import("../lib/compute");
	await runCodeTransform(repo, "deps", withDeps);
	const written = await execute(scan(withDeps), { branchId: "deps", maxRows: 0 });
	expect(written.rows[0]?.[1]).toBe("1.16.0");
	const [job] = await listJobs();
	expect(job.provider).toBe("local");
	expect(job.logs).toMatch(/(built|reused) environment/);
});

test.skipIf(!hasPython)("startRun builds a repo output that no pipeline targets", async () => {
	const { startRun } = await import("../services/build2");
	const run = await startRun(joined, "master");
	expect(run.error).toBeUndefined();
	expect(run.status).toBe("SUCCEEDED");
	expect(run.transactionRid).toBe(
		transactions.filter((t) => t.datasetRid === joined).at(-1)?.rid,
	);
	expect((await rowsOf(joined)).map((row) => row.amount_x2)).toEqual([40, 30.5]);
	const failed = await startRun(broken, "master");
	expect(failed.status).toBe("FAILED");
	expect(failed.error).toContain("ZeroDivisionError");
});
