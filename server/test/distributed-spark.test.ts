import { afterAll, expect, test } from "bun:test";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { pg } from "../db";
import { commitToBranch } from "../lib/code-repo";
import { commitCsv } from "../lib/dataset-write";
import { branches, dataDir, files, filesOf, flush, now, resources, schemas, transactions, txnsOf } from "../lib/store";
import { execute } from "../query/executor";
import { scan } from "../query/plan";
import "../services/code-transform-build";
import { runPipelineBuild } from "../services/pipeline-executor";

const provisionedPython = "/var/lib/fossantir/spark-venv/bin/python";
const python = process.env.FOSSANTIR_SPARK_PYTHON ?? (existsSync(provisionedPython) ? provisionedPython : undefined);
const createdRids: string[] = [];

afterAll(async () => {
	for (const rid of createdRids) {
		rmSync(join(dataDir, "datasets", rid), { recursive: true, force: true });
		for (const list of [resources, branches, schemas, transactions, files])
			for (let i = list.length - 1; i >= 0; i--)
				if ((list[i] as { rid?: string; datasetRid?: string }).rid === rid || (list[i] as { datasetRid?: string }).datasetRid === rid)
					list.splice(i, 1);
	}
	await flush();
	if (createdRids.length) {
		await pg`delete from code_commits where repo_rid in ${pg(createdRids)}`;
		await pg`delete from code_refs where repo_rid in ${pg(createdRids)}`;
		await pg`delete from code_repo_meta where repo_rid in ${pg(createdRids)}`;
	}
});

test.skipIf(!python)("builds a large repository transform on multiple Spark executors and commits the result", async () => {
	const suffix = crypto.randomUUID();
	const input = `ri.foundry.main.dataset.spark-in-${suffix}`;
	const output = `ri.foundry.main.dataset.spark-out-${suffix}`;
	const repo = `ri.stemma.main.repository.spark-${suffix}`;
	const stamp = now();
	createdRids.push(input, output, repo);
	for (const rid of [input, output, repo]) {
		resources.push({ rid, name: rid, type: rid === repo ? "code-repository" : "dataset", parent: null, createdBy: "test", createdAt: stamp, updatedAt: stamp });
		if (rid !== repo) branches.push({ rid: `ri.foundry-catalog.main.branch.${crypto.randomUUID()}`, id: "master", datasetRid: rid, parentBranchId: null, createdAt: stamp });
	}
	const size = 240_000;
	const partitions = 8;
	const parts = Array.from({ length: partitions }, (_, part) => `value\n${Array.from({ length: size / partitions }, (_, i) => i + part * size / partitions).join("\n")}\n`);
	commitCsv(input, "master", "SNAPSHOT", parts, [{ name: "value", type: "LONG", nullable: false }]);
	await commitToBranch(repo, "master", "aggregate across Spark executors", new Map([["src/compute.py", `
from transforms.api import Input, Output, transform_df
from pyspark.sql import SparkSession, functions as F

@transform_df(Output("${output}"), source=Input("${input}"))
def compute(source):
    spark = SparkSession.getActiveSession()
    sc = spark.sparkContext
    import time
    deadline = time.monotonic() + 15
    while sc._jsc.sc().getExecutorMemoryStatus().size() < 3 and time.monotonic() < deadline:
        time.sleep(0.2)
    def aggregate(rows):
        import os
        pid = os.getpid()
        total, count = 0, 0
        for row in rows:
            total += row.value
            count += 1
        yield (pid, total, count)
    keyed = source.repartition(16, F.col("value")).rdd.mapPartitions(aggregate)
    partials = spark.createDataFrame(keyed, "worker LONG, subtotal LONG, n LONG")
    return partials.agg(F.sum("subtotal").alias("total"), F.sum("n").alias("rows"), F.countDistinct("worker").alias("workers")).withColumn("application", F.lit(sc.applicationId))
`]]));
	const settings = {
		FOSSANTIR_SPARK_MASTER: "local-cluster[2,1,512]",
		FOSSANTIR_SPARK_PYTHON: python as string,
		SPARK_LOCAL_IP: "127.0.0.1",
		PYSPARK_PYTHON: python as string,
		PYSPARK_SUBMIT_ARGS: "--conf spark.ui.enabled=false --conf spark.driver.host=127.0.0.1 --conf spark.executor.memory=512m --conf spark.executor.cores=1 --conf spark.sql.shuffle.partitions=8 pyspark-shell",
	};
	const previous = Object.fromEntries(Object.keys(settings).map((key) => [key, process.env[key]]));
	try {
		Object.assign(process.env, settings);
		const built = await runPipelineBuild(output, "master");
		expect(built?.transactionRid).toBeTruthy();
		expect(txnsOf(output).at(-1)).toMatchObject({ rid: built?.transactionRid, status: "COMMITTED", type: "SNAPSHOT" });
		expect(filesOf(output).some((file) => file.transactionRid === built?.transactionRid && file.sizeBytes > 0)).toBe(true);
		await flush();
		const [stored] = await pg`select status from transactions where rid = ${built?.transactionRid}`;
		expect(stored?.status).toBe("COMMITTED");
		const result = await execute(scan(output));
		expect(result.rows).toHaveLength(1);
		const [total, rows, workers, application] = result.rows[0];
		expect(Number(total)).toBe(size * (size - 1) / 2);
		expect(Number(rows)).toBe(size);
		expect(Number(workers)).toBeGreaterThanOrEqual(2);
		expect(application).toMatch(/^app-/);
	} finally {
		for (const [key, value] of Object.entries(previous)) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
	}
});
