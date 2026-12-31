import { expect, setDefaultTimeout, test } from "bun:test";
import { commitToBranch } from "../lib/code-repo";
import { commitCsv } from "../lib/dataset-write";
import { branches, resources, schemaOf, txnsOf } from "../lib/store";
import { runCodeTransform } from "../lib/transform-runner";
import { execute } from "../query/executor";
import { scan } from "../query/plan";

setDefaultTimeout(60000);
const hasPython = Bun.spawnSync(["python3", "--version"]).exitCode === 0;
const suffix = crypto.randomUUID().slice(0, 8);
const stamp = "2026-01-01T00:00:00.000Z";

const makeDataset = (rid: string) => {
	resources.push({
		rid,
		name: rid.split(".").at(-1) as string,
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
};

const eventFields = [
	{ name: "id", type: "INTEGER", nullable: false },
	{ name: "user", type: "STRING", nullable: false },
	{ name: "amount", type: "INTEGER", nullable: false },
];

const rowsOf = async (rid: string) => {
	const result = await execute(scan(rid), { maxRows: 0 });
	return result.rows.map((row) =>
		Object.fromEntries(result.columns.map((c, i) => [c.name, (row as unknown[])[i]])),
	);
};

const events = `ri.foundry.main.dataset.cts-events-${suffix}`;
const ranked = `ri.foundry.main.dataset.cts-ranked-${suffix}`;
const nested = `ri.foundry.main.dataset.cts-nested-${suffix}`;
const flat = `ri.foundry.main.dataset.cts-flat-${suffix}`;
const doubled = `ri.foundry.main.dataset.cts-doubled-${suffix}`;
const repo = `ri.stemma.main.repository.cts-${suffix}`;

for (const rid of [events, ranked, nested, flat, doubled]) makeDataset(rid);
commitCsv(
	events,
	"master",
	"SNAPSHOT",
	"id,user,amount\n1,ada,5\n2,ada,20\n3,bob,7\n4,ada,20\n5,bob,1\n",
	eventFields,
);

const windowSource = `from transforms.api import transform_df, Input, Output
from pyspark.sql import functions as F
from pyspark.sql.window import Window


@transform_df(Output("${ranked}"), events=Input("${events}"))
def compute(events):
    by_time = Window.partitionBy("user").orderBy("id")
    by_amount = Window.partitionBy("user").orderBy(F.col("amount").desc())
    moving = by_time.rowsBetween(-1, Window.currentRow)
    return (
        events.withColumn("seq", F.row_number().over(by_time))
        .withColumn("running", F.sum("amount").over(by_time))
        .withColumn("previous", F.lag("amount", 1, 0).over(by_time))
        .withColumn("next_id", F.lead("id").over(by_time))
        .withColumn("rank", F.rank().over(by_amount))
        .withColumn("dense", F.dense_rank().over(by_amount))
        .withColumn("moving", F.sum("amount").over(moving))
        .withColumn("share", F.col("amount") / F.sum("amount").over(Window.partitionBy("user")))
        .orderBy("id")
    )
`;

const nestedSource = `from transforms.api import transform_df, Input, Output
from pyspark.sql import functions as F


@transform_df(Output("${nested}"), events=Input("${events}"))
def compute(events):
    return (
        events.groupBy("user")
        .agg(F.collect_list("amount").alias("amounts"), F.collect_set("amount").alias("distinct_amounts"))
        .withColumn("summary", F.struct("user", F.size("amounts").alias("n")))
        .withColumn("pair", F.array(F.col("user"), F.lit("x")))
        .orderBy("user")
    )
`;

const flatSource = `from transforms.api import transform_df, Input, Output
from pyspark.sql import functions as F


@transform_df(Output("${flat}"), nested=Input("${nested}"))
def compute(nested):
    return (
        nested.select("user", F.col("summary.n").alias("n"), F.explode("amounts").alias("amount"))
        .filter(F.array_contains(F.array(F.lit(20), F.lit(7)), F.col("amount")))
        .withColumn("first", F.element_at(F.array(F.col("amount"), F.lit(0)), 1))
        .orderBy("user", "amount")
    )
`;

const incrementalSource = `from transforms.api import transform, incremental, Input, Output


@incremental()
@transform(out=Output("${doubled}"), source=Input("${events}"))
def compute(source, out):
    out.write_dataframe(source.dataframe().select("id", (source.dataframe()["amount"] * 2).alias("twice")))
`;

resources.push({
	rid: repo,
	name: `cts-repo-${suffix}`,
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
		["transforms-python/src/app/window.py", windowSource],
		["transforms-python/src/app/nested.py", nestedSource],
		["transforms-python/src/app/flat.py", flatSource],
		["transforms-python/src/app/incremental.py", incrementalSource],
	]),
);

test.skipIf(!hasPython)("window functions partition, order and frame rows", async () => {
	await runCodeTransform(repo, "master", ranked);
	const rows = await rowsOf(ranked);
	const pick = (key: string) => rows.map((r) => Number(r[key]));
	expect(pick("seq")).toEqual([1, 2, 1, 3, 2]);
	expect(pick("running")).toEqual([5, 25, 7, 45, 8]);
	expect(pick("previous")).toEqual([0, 5, 0, 20, 7]);
	expect(rows.map((r) => (r.next_id === null ? null : Number(r.next_id)))).toEqual([
		2, 4, 5, null, null,
	]);
	expect(pick("rank")).toEqual([3, 1, 1, 1, 2]);
	expect(pick("dense")).toEqual([2, 1, 1, 1, 2]);
	expect(pick("moving")).toEqual([5, 25, 7, 40, 8]);
	expect(pick("share")[2]).toBeCloseTo(7 / 8);
});

test.skipIf(!hasPython)("struct and array columns survive a dataset round trip", async () => {
	await runCodeTransform(repo, "master", nested);
	expect(schemaOf(nested)?.fields.map((f) => [f.name, f.type])).toEqual([
		["user", "STRING"],
		["amounts", "ARRAY"],
		["distinct_amounts", "ARRAY"],
		["summary", "STRUCT"],
		["pair", "ARRAY"],
	]);
	const rows = await rowsOf(nested);
	expect(JSON.parse(rows[0].amounts as string)).toEqual([5, 20, 20]);
	expect(JSON.parse(rows[0].distinct_amounts as string)).toEqual([5, 20]);
	expect(JSON.parse(rows[1].summary as string)).toEqual({ user: "bob", n: 2 });
	await runCodeTransform(repo, "master", flat);
	expect(
		(await rowsOf(flat)).map((r) => [r.user, Number(r.n), Number(r.amount), Number(r.first)]),
	).toEqual([
		["ada", 3, 20, 20],
		["ada", 3, 20, 20],
		["bob", 2, 7, 7],
	]);
});

test.skipIf(!hasPython)("incremental transforms only process new input transactions", async () => {
	const first = await runCodeTransform(repo, "master", doubled);
	expect(first.mode).toBe("SNAPSHOT");
	expect((await rowsOf(doubled)).length).toBe(5);
	commitCsv(events, "master", "APPEND", "id,user,amount\n6,cy,50\n", eventFields);
	const second = await runCodeTransform(repo, "master", doubled);
	expect(second.mode).toBe("APPEND");
	const written = txnsOf(doubled).filter((t) => t.status === "COMMITTED");
	expect(written.map((t) => t.type)).toEqual(["SNAPSHOT", "APPEND"]);
	const rows = await rowsOf(doubled);
	expect(rows.map((r) => [Number(r.id), Number(r.twice)]).sort((a, b) => a[0] - b[0])).toEqual([
		[1, 10],
		[2, 40],
		[3, 14],
		[4, 40],
		[5, 2],
		[6, 100],
	]);
	const idle = await runCodeTransform(repo, "master", doubled);
	expect(idle.mode).toBe("APPEND");
	expect((await rowsOf(doubled)).length).toBe(6);
	commitCsv(events, "master", "SNAPSHOT", "id,user,amount\n7,dee,3\n", eventFields);
	const rebuilt = await runCodeTransform(repo, "master", doubled);
	expect(rebuilt.mode).toBe("SNAPSHOT");
	expect((await rowsOf(doubled)).map((r) => [Number(r.id), Number(r.twice)])).toEqual([[7, 6]]);
});
