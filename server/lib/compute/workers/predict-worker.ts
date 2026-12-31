import { createReadStream, createWriteStream, readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { predict, type TrainedModel } from "../../model-training";

const { model, columns } = JSON.parse(readFileSync("model.json", "utf8")) as {
	model: TrainedModel;
	columns: string[];
};
const out = createWriteStream("predictions.ndjson");
let count = 0;
for await (const line of createInterface({ input: createReadStream("rows.ndjson"), crlfDelay: Number.POSITIVE_INFINITY })) {
	if (!line) continue;
	const row = JSON.parse(line) as unknown[];
	const record = Object.fromEntries(columns.map((name, index) => [name, row[index]]));
	let value: unknown = null;
	try {
		value = predict(model, record);
	} catch {}
	if (!out.write(`${JSON.stringify(value)}\n`)) await new Promise((done) => out.once("drain", done));
	count += 1;
}
await new Promise((done) => out.end(done));
console.log(`scored ${count} rows`);
