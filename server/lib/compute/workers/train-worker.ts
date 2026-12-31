import { readFileSync, writeFileSync } from "node:fs";
import { type ExperimentParams, type PreparedData, searchModels } from "../../model-search";

const input = JSON.parse(readFileSync("input.json", "utf8")) as {
	prepared: PreparedData;
	params: ExperimentParams;
	trainerType: unknown;
};
try {
	let last = 0;
	const result = await searchModels(input.prepared, input.params, input.trainerType, (progress) => {
		if (progress - last < 0.1) return;
		last = progress;
		console.log(`progress ${progress.toFixed(2)}`);
	});
	writeFileSync("result.json", JSON.stringify(result));
	console.log(`trained ${result.settings.length} settings`);
} catch (error) {
	console.error(error instanceof Error ? error.message : String(error));
	process.exit(1);
}
