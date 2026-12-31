import { readFileSync } from "node:fs";
import { predict, type TrainedModel } from "../../model-training";

const [modelPath] = process.argv.slice(2);
const model = JSON.parse(readFileSync(modelPath, "utf8")) as TrainedModel;
const { rows } = JSON.parse(readFileSync(0, "utf8")) as { rows: Record<string, unknown>[] };
const predictions = rows.map((row) => {
	try {
		return predict(model, row);
	} catch (error) {
		return { error: error instanceof Error ? error.message : String(error) };
	}
});
process.stdout.write(JSON.stringify({ predictions }));
