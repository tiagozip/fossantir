import {
	type Algorithm,
	algorithmOfTrainerType,
	type Metrics,
	predict,
	type TrainedModel,
	type TrainingTask,
	trainModel,
} from "./model-training";


export type ExperimentParams = {
	grid: Record<string, unknown[]>;
	folds: number;
	seed: number;
	validationFraction: number;
};

export type SettingResult = {
	index: number;
	params: Record<string, unknown>;
	validation: Metrics;
	crossValidation?: { folds: Metrics[]; mean: Metrics };
	score: number;
	rank: number;
};

export type PreparedData = {
	task: TrainingTask;
	columns: string[];
	rows: unknown[][];
	target: string;
	features: string[];
	time?: string;
	horizon?: number;
};

export type SearchResult = {
	settings: SettingResult[];
	best: {
		index: number;
		params: Record<string, unknown>;
		metrics: Metrics;
		model: TrainedModel;
	};
};

const MAX_SETTINGS = 64;
const NUMERIC_OPTIONS = ["trees", "maxDepth", "minLeaf", "learningRate", "k", "iterations"];

type Slice = { row: unknown[]; position: number }[];

const shuffled = (count: number, seed: number) => {
	let state = seed >>> 0;
	const next = () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let t = state;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
	const order = Array.from({ length: count }, (_, index) => index);
	for (let i = count - 1; i > 0; i--) {
		const j = Math.floor(next() * (i + 1));
		[order[i], order[j]] = [order[j], order[i]];
	}
	return order;
};

export const numberOr = (value: unknown, fallback: number) =>
	typeof value === "number" && Number.isFinite(value) ? value : fallback;

const expand = (grid: Record<string, unknown[]>) => {
	const combos = Object.entries(grid).reduce<Record<string, unknown>[]>(
		(acc, [key, values]) =>
			acc.flatMap((base) => values.map((value) => ({ ...base, [key]: value }))),
		[{}],
	);
	if (combos.length > MAX_SETTINGS)
		throw new Error(
			`the grid has ${combos.length} settings, the limit is ${MAX_SETTINGS}`,
		);
	return combos;
};

const evaluate = (
	model: TrainedModel,
	task: TrainingTask,
	columns: string[],
	rows: Slice,
	target: string,
): Metrics => {
	const targetIndex = columns.indexOf(target);
	const pairs: [unknown, unknown][] = [];
	for (const { row, position } of rows) {
		const actual = row[targetIndex];
		if (actual === null || actual === undefined) continue;
		const input: Record<string, unknown> = { index: position };
		columns.forEach((name, index) => {
			input[name] = row[index];
		});
		try {
			pairs.push([actual, predict(model, input)]);
		} catch {}
	}
	if (task === "classification") {
		if (!pairs.length) throw new Error("no validation rows could be scored");
		return {
			accuracy:
				pairs.filter(([a, p]) => String(a) === String(p)).length / pairs.length,
			validationRows: pairs.length,
		};
	}
	const numeric = pairs
		.map(([a, p]) => [Number(a), Number(p)])
		.filter(([a, p]) => Number.isFinite(a) && Number.isFinite(p));
	if (!numeric.length) throw new Error("no validation rows could be scored");
	const errors = numeric.map(([a, p]) => a - p);
	const mean = numeric.reduce((sum, [a]) => sum + a, 0) / numeric.length;
	const total = numeric.reduce((sum, [a]) => sum + (a - mean) ** 2, 0);
	const residual = errors.reduce((sum, e) => sum + e * e, 0);
	return {
		rmse: Math.sqrt(residual / numeric.length),
		mae: errors.reduce((sum, e) => sum + Math.abs(e), 0) / numeric.length,
		r2: total === 0 ? 1 : 1 - residual / total,
		validationRows: numeric.length,
	};
};

const meanOf = (all: Metrics[]) =>
	Object.fromEntries(
		Object.keys(all[0] ?? {}).map((key) => [
			key,
			all.reduce((sum, item) => sum + item[key], 0) / all.length,
		]),
	);

export const searchModels = async (
	prepared: PreparedData,
	params: ExperimentParams,
	trainerType: unknown,
	onProgress: (progress: number) => Promise<void> | void = () => undefined,
): Promise<SearchResult> => {
	const settings = expand(params.grid);
	for (const setting of settings) {
		const names = setting.features;
		if (names === undefined) continue;
		if (
			!Array.isArray(names) ||
			!names.length ||
			names.some((name) => typeof name !== "string")
		)
			throw new Error("grid features must be lists of column names");
		const missing = (names as string[]).find(
			(name) => !prepared.columns.includes(name),
		);
		if (missing)
			throw new Error(`column "${missing}" is not in the input dataset`);
	}
	const { task, columns, rows, target, time } = prepared;
	const { folds, seed } = params;
	if (rows.length < 2)
		throw new Error("the input dataset needs at least two rows");
	if (folds > rows.length)
		throw new Error(
			`${folds} folds need at least ${folds} rows, the dataset has ${rows.length}`,
		);
	const chronological = task === "forecast";
	const order = chronological
		? Array.from({ length: rows.length }, (_, index) => index)
		: shuffled(rows.length, seed);
	const valCount = Math.min(
		rows.length - 1,
		Math.max(1, Math.round(rows.length * params.validationFraction)),
	);
	const valIndexes = chronological
		? order.slice(rows.length - valCount)
		: order.slice(0, valCount);
	const trainIndexes = chronological
		? order.slice(0, rows.length - valCount)
		: order.slice(valCount);
	const pick = (indexes: number[]): Slice =>
		indexes.map((position) => ({ row: rows[position], position }));
	const units = settings.length * (folds > 1 ? folds + 1 : 1) + 1;
	let done = 0;
	const advance = async () => {
		done += 1;
		await onProgress(Math.min(0.99, done / units));
	};
	const fit = (subset: Slice, setting: Record<string, unknown>) => {
		const limitRows = numberOr(setting.maxTrainRows, subset.length);
		const used = chronological
			? subset.slice(0, limitRows)
			: shuffled(subset.length, seed + 1)
					.slice(0, limitRows)
					.map((index) => subset[index]);
		return trainModel(
			task,
			columns,
			used.map((item) => item.row),
			{
				target,
				features:
					(setting.features as string[] | undefined) ?? prepared.features,
				time,
				horizon: numberOr(setting.horizon, prepared.horizon ?? 1),
				algorithm:
					(setting.algorithm as Algorithm | undefined) ??
					algorithmOfTrainerType(trainerType),
				seed,
				...Object.fromEntries(
					NUMERIC_OPTIONS.filter((key) => typeof setting[key] === "number").map(
						(key) => [key, setting[key]],
					),
				),
			},
		);
	};
	const foldOrder = chronological ? order : shuffled(rows.length, seed + 2);
	const block = Math.ceil(rows.length / folds);
	const results: SettingResult[] = [];
	for (const [index, setting] of settings.entries()) {
		const validation = evaluate(
			fit(pick(trainIndexes), setting),
			task,
			columns,
			pick(valIndexes),
			target,
		);
		await advance();
		let crossValidation: SettingResult["crossValidation"];
		if (folds > 1) {
			const perFold: Metrics[] = [];
			for (let fold = 0; fold < folds; fold++) {
				const held = chronological
					? foldOrder.slice(fold * block, (fold + 1) * block)
					: foldOrder.filter((_, i) => i % folds === fold);
				const training = chronological
					? foldOrder.slice(0, fold * block)
					: foldOrder.filter((_, i) => i % folds !== fold);
				if (held.length && training.length >= 2)
					perFold.push(
						evaluate(
							fit(pick(training), setting),
							task,
							columns,
							pick(held),
							target,
						),
					);
				await advance();
			}
			if (!perFold.length)
				throw new Error("cross validation produced no usable folds");
			crossValidation = { folds: perFold, mean: meanOf(perFold) };
		}
		const scored = crossValidation?.mean ?? validation;
		results.push({
			index,
			params: setting,
			validation,
			crossValidation,
			score: task === "classification" ? scored.accuracy : -scored.rmse,
			rank: 0,
		});
	}
	[...results]
		.sort((a, b) => b.score - a.score || a.index - b.index)
		.forEach((item, position) => {
			item.rank = position + 1;
		});
	const winner = results.find((item) => item.rank === 1) as SettingResult;
	const model = fit(pick(order.slice().sort((a, b) => a - b)), winner.params);
	const metrics: Metrics = {
		...model.metrics,
		...winner.validation,
		...Object.fromEntries(
			Object.entries(winner.crossValidation?.mean ?? {}).map(([key, value]) => [
				`cv_${key}`,
				value,
			]),
		),
	};
	model.metrics = metrics;
	return {
		settings: results,
		best: { index: winner.index, params: winner.params, metrics, model },
	};
};
