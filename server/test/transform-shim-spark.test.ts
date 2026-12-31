import { expect, test } from "bun:test";
import { join } from "node:path";

const hasPython = Bun.spawnSync(["python3", "--version"]).exitCode === 0;
const shim = join(import.meta.dir, "../lib/transform-shim");

const run = (source: string) => {
	const result = Bun.spawnSync(["python3", "-c", source], {
		env: { PATH: process.env.PATH ?? "", PYTHONPATH: shim },
	});
	if (result.exitCode !== 0) throw new Error(result.stderr.toString());
	return JSON.parse(result.stdout.toString());
};

const prelude = `
import json
import transforms.api
from pyspark.sql import functions as F, Window
from pyspark.sql.types import StringType, LongType
from transforms.api import Frame
rows = [
    {"region": "eu", "name": "a", "amount": 10},
    {"region": "eu", "name": "b", "amount": 30},
    {"region": "eu", "name": "c", "amount": 30},
    {"region": "us", "name": "d", "amount": 5},
]
df = Frame(["region", "name", "amount"], rows)
`;

test.skipIf(!hasPython)("window functions rank, lag and running sums", () => {
	const out = run(`${prelude}
w = Window.partitionBy("region").orderBy(F.col("amount").desc())
running = Window.partitionBy("region").orderBy("amount")
res = (df.withColumn("rn", F.row_number().over(w))
  .withColumn("rk", F.rank().over(w))
  .withColumn("dr", F.dense_rank().over(w))
  .withColumn("prev", F.lag("name").over(w))
  .withColumn("total", F.sum("amount").over(Window.partitionBy("region")))
  .withColumn("run", F.sum("amount").over(running))
  .orderBy("name"))
print(json.dumps(res.collect()))
`);
	expect(out.map((r: Record<string, unknown>) => [r.name, r.rn, r.rk, r.dr, r.prev, r.total, r.run])).toEqual([
		["a", 3, 3, 2, "c", 70, 10],
		["b", 1, 1, 1, null, 70, 70],
		["c", 2, 1, 1, "b", 70, 70],
		["d", 1, 1, 1, null, 5, 5],
	]);
});

test.skipIf(!hasPython)("udfs, arrays, structs and explode", () => {
	const out = run(`${prelude}
shout = F.udf(lambda s: s.upper() + "!", StringType())
grouped = df.groupBy("region").agg(F.collect_list("name").alias("names"))
exploded = grouped.select("region", F.explode("names").alias("name")).orderBy("name")
res = (df.withColumn("loud", shout(F.col("name")))
  .withColumn("pair", F.array("name", "region"))
  .withColumn("info", F.struct("name", "amount"))
  .withColumn("first", F.col("pair").getItem(0))
  .withColumn("amt", F.col("info").getField("amount").cast(LongType()))
  .withColumn("n", F.size("pair"))
  .orderBy("name").limit(1))
print(json.dumps({"rows": res.collect(), "grouped": grouped.orderBy("region").collect(), "exploded": [r["name"] for r in exploded.collect()]}))
`);
	expect(out.rows[0]).toMatchObject({
		loud: "A!",
		pair: ["a", "eu"],
		info: { name: "a", amount: 10 },
		first: "a",
		amt: 10,
		n: 2,
	});
	expect(out.grouped).toEqual([
		{ region: "eu", names: ["a", "b", "c"] },
		{ region: "us", names: ["d"] },
	]);
	expect(out.exploded).toEqual(["a", "b", "c", "d"]);
});
