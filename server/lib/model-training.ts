export type TrainingTask =
	| "regression"
	| "classification"
	| "forecast"
	| "clustering";

export type Algorithm =
	| "linear"
	| "naive-bayes"
	| "tree"
	| "forest"
	| "gbt"
	| "logistic"
	| "kmeans";

export type TrainingOptions = {
	target: string;
	features?: string[];
	time?: string;
	horizon?: number;
	algorithm?: Algorithm;
	seed?: number;
	trees?: number;
	maxDepth?: number;
	minLeaf?: number;
	learningRate?: number;
	k?: number;
	iterations?: number;
};

export type TreeData = {
	outputs: number;
	feature: number[];
	threshold: number[];
	left: number[];
	right: number[];
	value: number[];
};

type EnsembleBase = {
	target: string;
	features: string[];
	time: string | null;
	rows: number;
	metrics: Metrics;
	importances: number[];
};

export type Metrics = Record<string, number>;

export type TrainedModel =
	| {
			kind: "linear";
			task: "regression" | "forecast";
			target: string;
			features: string[];
			time: string | null;
			means: number[];
			scales: number[];
			intercept: number;
			weights: number[];
			horizon: number;
			rows: number;
			metrics: Metrics;
	  }
	| {
			kind: "naive-bayes";
			task: "classification";
			target: string;
			features: string[];
			means: number[];
			scales: number[];
			classes: {
				label: string;
				prior: number;
				means: number[];
				variances: number[];
			}[];
			rows: number;
			metrics: Metrics;
	  }
	| (EnsembleBase & {
			kind: "tree";
			task: "regression" | "classification" | "forecast";
			labels: string[];
			tree: TreeData;
	  })
	| (EnsembleBase & {
			kind: "forest";
			task: "regression" | "classification" | "forecast";
			labels: string[];
			trees: TreeData[];
	  })
	| (EnsembleBase & {
			kind: "gbt";
			task: "regression" | "classification" | "forecast";
			loss: "squared" | "logistic";
			labels: string[];
			base: number;
			learningRate: number;
			trees: TreeData[];
	  })
	| (EnsembleBase & {
			kind: "logistic";
			task: "classification";
			labels: string[];
			means: number[];
			scales: number[];
			weights: number[];
			bias: number[];
	  })
	| (EnsembleBase & {
			kind: "kmeans";
			task: "clustering";
			means: number[];
			scales: number[];
			centers: number[];
			sizes: number[];
	  });

const trainerSpecs: Record<string, { task: TrainingTask; algorithm?: Algorithm }> =
	{
		TABULAR_REGRESSION: { task: "regression" },
		TABULAR_CLASSIFICATION: { task: "classification" },
		TIME_SERIES: { task: "forecast" },
		DECISION_TREE_REGRESSION: { task: "regression", algorithm: "tree" },
		DECISION_TREE_CLASSIFICATION: { task: "classification", algorithm: "tree" },
		RANDOM_FOREST_REGRESSION: { task: "regression", algorithm: "forest" },
		RANDOM_FOREST_CLASSIFICATION: { task: "classification", algorithm: "forest" },
		GRADIENT_BOOSTING_REGRESSION: { task: "regression", algorithm: "gbt" },
		GRADIENT_BOOSTING_CLASSIFICATION: { task: "classification", algorithm: "gbt" },
		XGBOOST_REGRESSION: { task: "regression", algorithm: "gbt" },
		XGBOOST_CLASSIFICATION: { task: "classification", algorithm: "gbt" },
		LOGISTIC_REGRESSION: { task: "classification", algorithm: "logistic" },
		TABULAR_CLUSTERING: { task: "clustering", algorithm: "kmeans" },
		KMEANS: { task: "clustering", algorithm: "kmeans" },
		K_MEANS: { task: "clustering", algorithm: "kmeans" },
	};

export const taskOfTrainerType = (type: unknown): TrainingTask | undefined =>
	typeof type === "string" ? trainerSpecs[type.toUpperCase()]?.task : undefined;

export const algorithmOfTrainerType = (type: unknown): Algorithm | undefined =>
	typeof type === "string" ? trainerSpecs[type.toUpperCase()]?.algorithm : undefined;

const numeric = (value: unknown) => {
	if (typeof value === "number") return Number.isFinite(value) ? value : null;
	if (typeof value === "boolean") return value ? 1 : 0;
	if (typeof value === "bigint") return Number(value);
	if (value instanceof Date) return value.getTime();
	if (typeof value !== "string" || value.trim() === "") return null;
	const parsed = Number(value);
	if (Number.isFinite(parsed)) return parsed;
	const time = Date.parse(value);
	return Number.isFinite(time) ? time : null;
};

const solve = (matrix: number[][], vector: number[]) => {
	const n = vector.length;
	const a = matrix.map((row, i) => [...row, vector[i]]);
	for (let col = 0; col < n; col++) {
		let pivot = col;
		for (let row = col + 1; row < n; row++)
			if (Math.abs(a[row][col]) > Math.abs(a[pivot][col])) pivot = row;
		[a[col], a[pivot]] = [a[pivot], a[col]];
		const divisor = a[col][col];
		if (Math.abs(divisor) < 1e-12) continue;
		for (let k = col; k <= n; k++) a[col][k] /= divisor;
		for (let row = 0; row < n; row++) {
			if (row === col) continue;
			const factor = a[row][col];
			if (factor === 0) continue;
			for (let k = col; k <= n; k++) a[row][k] -= factor * a[col][k];
		}
	}
	return a.map((row) => row[n]);
};

const standardize = (matrix: number[][], width: number) => {
	const means: number[] = [];
	const scales: number[] = [];
	for (let j = 0; j < width; j++) {
		const column = matrix.map((row) => row[j]);
		const mean = column.reduce((sum, v) => sum + v, 0) / column.length;
		const variance =
			column.reduce((sum, v) => sum + (v - mean) ** 2, 0) / column.length;
		means.push(mean);
		scales.push(Math.sqrt(variance) || 1);
	}
	return { means, scales };
};

const split = <T>(items: T[]) => {
	if (items.length < 10) return { train: items, test: items };
	return {
		train: items.filter((_, index) => index % 5 !== 4),
		test: items.filter((_, index) => index % 5 === 4),
	};
};

const indexOfColumn = (columns: string[], name: string) => {
	const index = columns.indexOf(name);
	if (index < 0) throw new Error(`column "${name}" is not in the input dataset`);
	return index;
};

const pickFeatures = (
	columns: string[],
	rows: unknown[][],
	options: TrainingOptions,
) => {
	const excluded = new Set([options.target, options.time].filter(Boolean));
	const candidates = (options.features ?? columns).filter(
		(name) => !excluded.has(name),
	);
	const features = candidates.filter((name) => {
		const index = indexOfColumn(columns, name);
		const sample = rows
			.map((row) => row[index])
			.filter((v) => v !== null && v !== undefined && v !== "");
		return sample.length > 0 && sample.every((v) => numeric(v) !== null);
	});
	if (options.features) {
		const dropped = candidates.filter((name) => !features.includes(name));
		if (dropped.length)
			throw new Error(`feature columns are not numeric: ${dropped.join(", ")}`);
	}
	return features;
};

const fitLinear = (
	task: "regression" | "forecast",
	columns: string[],
	rows: unknown[][],
	options: TrainingOptions,
): TrainedModel => {
	const targetIndex = indexOfColumn(columns, options.target);
	const timeIndex = options.time ? indexOfColumn(columns, options.time) : -1;
	const features =
		task === "forecast" ? [] : pickFeatures(columns, rows, options);
	if (task === "regression" && !features.length)
		throw new Error("no numeric feature columns to train on");
	const usable = rows
		.map((row, position) => ({
			position,
			x:
				task === "forecast"
					? [timeIndex >= 0 ? numeric(row[timeIndex]) : position]
					: features.map((name) => numeric(row[columns.indexOf(name)])),
			y: numeric(row[targetIndex]),
		}))
		.filter(
			(item): item is { position: number; x: number[]; y: number } =>
				item.y !== null && item.x.every((v) => v !== null),
		);
	if (usable.length < 2)
		throw new Error("fewer than two rows have a numeric target and features");
	if (task === "forecast" && timeIndex >= 0)
		usable.sort((a, b) => a.x[0] - b.x[0]);
	const width = usable[0].x.length;
	const { train, test } = split(usable);
	const { means, scales } = standardize(
		train.map((item) => item.x),
		width,
	);
	const scaled = (x: number[]) => x.map((v, j) => (v - means[j]) / scales[j]);
	const design = train.map((item) => [1, ...scaled(item.x)]);
	const size = width + 1;
	const gram = Array.from({ length: size }, () => Array(size).fill(0));
	const moment = Array(size).fill(0);
	design.forEach((row, i) => {
		for (let a = 0; a < size; a++) {
			moment[a] += row[a] * train[i].y;
			for (let b = 0; b < size; b++) gram[a][b] += row[a] * row[b];
		}
	});
	for (let a = 1; a < size; a++) gram[a][a] += 1e-6;
	const [intercept, ...weights] = solve(gram, moment);
	const predictRow = (x: number[]) =>
		intercept + scaled(x).reduce((sum, v, j) => sum + v * weights[j], 0);
	const errors = test.map((item) => item.y - predictRow(item.x));
	const meanY = test.reduce((sum, item) => sum + item.y, 0) / test.length;
	const total = test.reduce((sum, item) => sum + (item.y - meanY) ** 2, 0);
	const residual = errors.reduce((sum, e) => sum + e * e, 0);
	return {
		kind: "linear",
		task,
		target: options.target,
		features,
		time: options.time ?? null,
		means,
		scales,
		intercept,
		weights,
		horizon: Math.max(1, Math.floor(options.horizon ?? 1)),
		rows: usable.length,
		metrics: {
			rmse: Math.sqrt(residual / test.length),
			mae: errors.reduce((sum, e) => sum + Math.abs(e), 0) / test.length,
			r2: total === 0 ? 1 : 1 - residual / total,
			trainRows: train.length,
			testRows: test.length,
		},
	};
};

const fitNaiveBayes = (
	columns: string[],
	rows: unknown[][],
	options: TrainingOptions,
): TrainedModel => {
	const targetIndex = indexOfColumn(columns, options.target);
	const features = pickFeatures(columns, rows, options);
	if (!features.length) throw new Error("no numeric feature columns to train on");
	const usable = rows
		.map((row) => ({
			x: features.map((name) => numeric(row[columns.indexOf(name)])),
			label:
				row[targetIndex] === null || row[targetIndex] === undefined
					? null
					: String(row[targetIndex]),
		}))
		.filter(
			(item): item is { x: number[]; label: string } =>
				item.label !== null && item.x.every((v) => v !== null),
		);
	if (usable.length < 2) throw new Error("fewer than two labelled rows");
	const { train, test } = split(usable);
	const { means, scales } = standardize(
		train.map((item) => item.x),
		features.length,
	);
	const scaled = (x: number[]) => x.map((v, j) => (v - means[j]) / scales[j]);
	const labels = [...new Set(train.map((item) => item.label))].sort();
	if (labels.length < 2) throw new Error("the target column has fewer than two classes");
	const classes = labels.map((label) => {
		const members = train
			.filter((item) => item.label === label)
			.map((item) => scaled(item.x));
		const classMeans = features.map(
			(_, j) => members.reduce((sum, row) => sum + row[j], 0) / members.length,
		);
		const variances = features.map(
			(_, j) =>
				members.reduce((sum, row) => sum + (row[j] - classMeans[j]) ** 2, 0) /
					members.length +
				1e-6,
		);
		return {
			label,
			prior: members.length / train.length,
			means: classMeans,
			variances,
		};
	});
	const model: TrainedModel = {
		kind: "naive-bayes",
		task: "classification",
		target: options.target,
		features,
		means,
		scales,
		classes,
		rows: usable.length,
		metrics: {},
	};
	const hits = test.filter(
		(item) =>
			predictClass(model, item.x) === item.label,
	).length;
	model.metrics = {
		accuracy: hits / test.length,
		classes: classes.length,
		trainRows: train.length,
		testRows: test.length,
	};
	return model;
};

const predictClass = (
	model: Extract<TrainedModel, { kind: "naive-bayes" }>,
	x: number[],
) => {
	const z = x.map((v, j) => (v - model.means[j]) / model.scales[j]);
	let best = model.classes[0].label;
	let bestScore = Number.NEGATIVE_INFINITY;
	for (const item of model.classes) {
		const score =
			Math.log(item.prior) +
			z.reduce(
				(sum, v, j) =>
					sum -
					0.5 * Math.log(2 * Math.PI * item.variances[j]) -
					(v - item.means[j]) ** 2 / (2 * item.variances[j]),
				0,
			);
		if (score > bestScore) {
			bestScore = score;
			best = item.label;
		}
	}
	return best;
};

const rngOf = (seed: number) => {
	let state = seed >>> 0;
	return () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let t = state;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
};

type Dataset = {
	features: string[];
	width: number;
	x: Float64Array;
	y: number[];
	labels: string[];
	train: number[];
	test: number[];
	rows: number;
};

const prepare = (
	task: TrainingTask,
	columns: string[],
	rows: unknown[][],
	options: TrainingOptions,
): Dataset => {
	const labelled = task !== "clustering";
	const targetIndex = labelled ? indexOfColumn(columns, options.target) : -1;
	const timeIndex = options.time ? indexOfColumn(columns, options.time) : -1;
	const features =
		task === "forecast"
			? [options.time ?? "index"]
			: pickFeatures(columns, rows, options);
	if (!features.length) throw new Error("no numeric feature columns to train on");
	const indices = features.map((name) => columns.indexOf(name));
	const kept: { x: number[]; y: number | string }[] = [];
	rows.forEach((row, position) => {
		const x =
			task === "forecast"
				? [timeIndex >= 0 ? numeric(row[timeIndex]) : position]
				: indices.map((index) => numeric(row[index]));
		if (x.some((v) => v === null)) return;
		if (!labelled) {
			kept.push({ x: x as number[], y: 0 });
			return;
		}
		const raw = row[targetIndex];
		if (task === "classification") {
			if (raw === null || raw === undefined) return;
			kept.push({ x: x as number[], y: String(raw) });
			return;
		}
		const y = numeric(raw);
		if (y === null) return;
		kept.push({ x: x as number[], y });
	});
	if (kept.length < 2) throw new Error("fewer than two usable rows");
	if (task === "forecast" && timeIndex >= 0) kept.sort((a, b) => a.x[0] - b.x[0]);
	const width = features.length;
	const x = new Float64Array(kept.length * width);
	for (let i = 0; i < kept.length; i++) x.set(kept[i].x, i * width);
	let labels: string[] = [];
	let y: number[];
	if (task === "classification") {
		labels = [...new Set(kept.map((item) => item.y as string))].sort();
		if (labels.length < 2)
			throw new Error("the target column has fewer than two classes");
		const lookup = new Map(labels.map((label, i) => [label, i]));
		y = kept.map((item) => lookup.get(item.y as string) as number);
	} else y = kept.map((item) => item.y as number);
	const all = kept.map((_, i) => i);
	const { train, test } =
		task === "clustering" ? { train: all, test: [] } : split(all);
	return { features, width, x, y, labels, train, test, rows: kept.length };
};

const sliceRows = (data: Dataset, indices: number[]) => {
	const out = new Float64Array(indices.length * data.width);
	for (let i = 0; i < indices.length; i++)
		out.set(
			data.x.subarray(indices[i] * data.width, (indices[i] + 1) * data.width),
			i * data.width,
		);
	return out;
};

const buildEdges = (x: Float64Array, count: number, width: number) => {
	const maxBins = 128;
	const edges: number[][] = [];
	for (let j = 0; j < width; j++) {
		const column = new Float64Array(count);
		for (let i = 0; i < count; i++) column[i] = x[i * width + j];
		column.sort();
		const distinct: number[] = [];
		for (const v of column)
			if (distinct.length === 0 || distinct[distinct.length - 1] !== v)
				distinct.push(v);
		if (distinct.length <= maxBins) {
			edges.push(distinct.slice(0, -1));
			continue;
		}
		const picked: number[] = [];
		for (let q = 1; q < maxBins; q++) {
			const v = distinct[Math.floor((q * distinct.length) / maxBins)];
			if (picked[picked.length - 1] !== v) picked.push(v);
		}
		edges.push(picked);
	}
	return edges;
};

const binMatrix = (
	x: Float64Array,
	count: number,
	width: number,
	edges: number[][],
) => {
	const bins = new Uint8Array(count * width);
	for (let j = 0; j < width; j++) {
		const list = edges[j];
		for (let i = 0; i < count; i++) {
			const value = x[i * width + j];
			let lo = 0;
			let hi = list.length;
			while (lo < hi) {
				const mid = (lo + hi) >> 1;
				if (value <= list[mid]) hi = mid;
				else lo = mid + 1;
			}
			bins[j * count + i] = lo;
		}
	}
	return bins;
};

type BuildInput = {
	bins: Uint8Array;
	count: number;
	width: number;
	edges: number[][];
	y: ArrayLike<number>;
	classes: number;
	rows: Int32Array;
	maxDepth: number;
	minLeaf: number;
	mtry: number;
	rng: () => number;
	importance: Float64Array;
	leaf?: (idx: Int32Array, lo: number, hi: number) => number;
};

const buildTree = (input: BuildInput): TreeData => {
	const { bins, count, width, edges, y, classes, maxDepth, minLeaf } = input;
	const { mtry, rng, importance, leaf } = input;
	const outputs = classes > 0 ? classes : 1;
	const idx = Int32Array.from(input.rows);
	const tree: TreeData = {
		outputs,
		feature: [],
		threshold: [],
		left: [],
		right: [],
		value: [],
	};
	const hist = new Float64Array(257 * outputs);
	const binCount = new Float64Array(257);
	const leftStats = new Float64Array(outputs);
	const order = Array.from({ length: width }, (_, i) => i);
	const grow = (lo: number, hi: number, depth: number): number => {
		const node = tree.feature.length;
		tree.feature.push(-1);
		tree.threshold.push(0);
		tree.left.push(-1);
		tree.right.push(-1);
		const rows = hi - lo;
		const stats = new Float64Array(outputs);
		if (classes > 0) for (let i = lo; i < hi; i++) stats[y[idx[i]]]++;
		else for (let i = lo; i < hi; i++) stats[0] += y[idx[i]];
		if (classes > 0)
			for (let c = 0; c < outputs; c++) tree.value.push(stats[c] / rows);
		else tree.value.push(leaf ? leaf(idx, lo, hi) : stats[0] / rows);
		if (depth >= maxDepth || rows < 2 * minLeaf) return node;
		if (classes > 0 && stats.some((c) => c === rows)) return node;
		let parent = 0;
		for (let o = 0; o < outputs; o++) parent += (stats[o] * stats[o]) / rows;
		let bestGain = 1e-10 * (Math.abs(parent) + 1);
		let bestFeature = -1;
		let bestBin = -1;
		const tried = Math.min(mtry, width);
		for (let k = 0; k < tried; k++) {
			const pick = k + Math.floor(rng() * (width - k));
			[order[k], order[pick]] = [order[pick], order[k]];
			const feature = order[k];
			const edgeCount = edges[feature].length;
			if (edgeCount === 0) continue;
			hist.fill(0, 0, (edgeCount + 1) * outputs);
			binCount.fill(0, 0, edgeCount + 1);
			const offset = feature * count;
			if (classes > 0)
				for (let i = lo; i < hi; i++) {
					const row = idx[i];
					const b = bins[offset + row];
					hist[b * outputs + y[row]]++;
					binCount[b]++;
				}
			else
				for (let i = lo; i < hi; i++) {
					const row = idx[i];
					const b = bins[offset + row];
					hist[b] += y[row];
					binCount[b]++;
				}
			leftStats.fill(0);
			let leftRows = 0;
			for (let b = 0; b < edgeCount; b++) {
				leftRows += binCount[b];
				for (let o = 0; o < outputs; o++) leftStats[o] += hist[b * outputs + o];
				const rightRows = rows - leftRows;
				if (leftRows < minLeaf || rightRows < minLeaf) continue;
				let candidate = 0;
				for (let o = 0; o < outputs; o++) {
					const l = leftStats[o];
					const r = stats[o] - l;
					candidate += (l * l) / leftRows + (r * r) / rightRows;
				}
				const gain = candidate - parent;
				if (gain > bestGain) {
					bestGain = gain;
					bestFeature = feature;
					bestBin = b;
				}
			}
		}
		if (bestFeature < 0) return node;
		const offset = bestFeature * count;
		let i = lo;
		let j = hi - 1;
		while (i <= j) {
			if (bins[offset + idx[i]] <= bestBin) i++;
			else {
				const swap = idx[i];
				idx[i] = idx[j];
				idx[j] = swap;
				j--;
			}
		}
		if (i === lo || i === hi) return node;
		tree.feature[node] = bestFeature;
		tree.threshold[node] = edges[bestFeature][bestBin];
		importance[bestFeature] += bestGain;
		const left = grow(lo, i, depth + 1);
		const right = grow(i, hi, depth + 1);
		tree.left[node] = left;
		tree.right[node] = right;
		return node;
	};
	grow(0, idx.length, 0);
	return tree;
};

const walk = (tree: TreeData, x: ArrayLike<number>) => {
	let node = 0;
	while (tree.feature[node] >= 0)
		node =
			x[tree.feature[node]] <= tree.threshold[node]
				? tree.left[node]
				: tree.right[node];
	return node * tree.outputs;
};

const sigmoid = (v: number) => 1 / (1 + Math.exp(-v));

const softmax = (logits: number[]) => {
	const top = Math.max(...logits);
	const exps = logits.map((v) => Math.exp(v - top));
	const sum = exps.reduce((a, b) => a + b, 0);
	return exps.map((v) => v / sum);
};

const normalized = (values: ArrayLike<number>) => {
	const list = Array.from(values);
	const sum = list.reduce((a, b) => a + b, 0);
	return list.map((v) => (sum > 0 ? v / sum : 0));
};

const standardizeFlat = (x: Float64Array, count: number, width: number) => {
	const means: number[] = [];
	const scales: number[] = [];
	for (let j = 0; j < width; j++) {
		let sum = 0;
		for (let i = 0; i < count; i++) sum += x[i * width + j];
		const mean = sum / count;
		let variance = 0;
		for (let i = 0; i < count; i++) variance += (x[i * width + j] - mean) ** 2;
		means.push(mean);
		scales.push(Math.sqrt(variance / count) || 1);
	}
	const z = new Float64Array(x.length);
	for (let i = 0; i < count; i++)
		for (let j = 0; j < width; j++)
			z[i * width + j] = (x[i * width + j] - means[j]) / scales[j];
	return { means, scales, z };
};

type Scorable = Exclude<
	TrainedModel,
	{ kind: "linear" } | { kind: "naive-bayes" }
>;

const score = (model: Scorable, x: ArrayLike<number>): number[] => {
	if (model.kind === "tree") {
		const at = walk(model.tree, x);
		return model.tree.value.slice(at, at + model.tree.outputs);
	}
	if (model.kind === "forest") {
		const outputs = model.trees[0].outputs;
		const sum = new Array<number>(outputs).fill(0);
		for (const tree of model.trees) {
			const at = walk(tree, x);
			for (let o = 0; o < outputs; o++) sum[o] += tree.value[at + o];
		}
		return sum.map((v) => v / model.trees.length);
	}
	if (model.kind === "gbt") {
		let raw = model.base;
		for (const tree of model.trees)
			raw += model.learningRate * tree.value[walk(tree, x)];
		if (model.loss === "squared") return [raw];
		const p = sigmoid(raw);
		return [1 - p, p];
	}
	const width = model.features.length;
	if (model.kind === "logistic") {
		const logits = model.labels.map((_, c) => {
			let sum = model.bias[c];
			for (let j = 0; j < width; j++)
				sum +=
					((x[j] - model.means[j]) / model.scales[j]) *
					model.weights[c * width + j];
			return sum;
		});
		return softmax(logits);
	}
	let best = 0;
	let bestDistance = Number.POSITIVE_INFINITY;
	for (let c = 0; c < model.sizes.length; c++) {
		let distance = 0;
		for (let j = 0; j < width; j++)
			distance +=
				((x[j] - model.means[j]) / model.scales[j] -
					model.centers[c * width + j]) **
				2;
		if (distance < bestDistance) {
			bestDistance = distance;
			best = c;
		}
	}
	return [best];
};

const argmax = (values: number[]) => {
	let best = 0;
	for (let i = 1; i < values.length; i++) if (values[i] > values[best]) best = i;
	return best;
};

const regressionMetrics = (actual: number[], predicted: number[]) => {
	const errors = actual.map((v, i) => v - predicted[i]);
	const mean = actual.reduce((a, b) => a + b, 0) / actual.length;
	const total = actual.reduce((sum, v) => sum + (v - mean) ** 2, 0);
	const residual = errors.reduce((sum, e) => sum + e * e, 0);
	return {
		rmse: Math.sqrt(residual / actual.length),
		mae: errors.reduce((sum, e) => sum + Math.abs(e), 0) / actual.length,
		r2: total === 0 ? 1 : 1 - residual / total,
	};
};

const aucOf = (positive: boolean[], scores: number[]) => {
	const pos = positive.filter(Boolean).length;
	const neg = positive.length - pos;
	if (pos === 0 || neg === 0) return null;
	const order = scores.map((_, i) => i).sort((a, b) => scores[a] - scores[b]);
	let rankSum = 0;
	let i = 0;
	while (i < order.length) {
		let j = i;
		while (j + 1 < order.length && scores[order[j + 1]] === scores[order[i]]) j++;
		const rank = (i + j) / 2 + 1;
		for (let k = i; k <= j; k++) if (positive[order[k]]) rankSum += rank;
		i = j + 1;
	}
	return (rankSum - (pos * (pos + 1)) / 2) / (pos * neg);
};

const classificationMetrics = (
	actual: number[],
	probs: number[][],
	classes: number,
) => {
	const predicted = probs.map(argmax);
	const hits = actual.filter((v, i) => v === predicted[i]).length;
	let f1Sum = 0;
	let f1Count = 0;
	for (let c = 0; c < classes; c++) {
		let tp = 0;
		let fp = 0;
		let fn = 0;
		actual.forEach((v, i) => {
			if (v === c && predicted[i] === c) tp++;
			else if (v !== c && predicted[i] === c) fp++;
			else if (v === c && predicted[i] !== c) fn++;
		});
		if (tp + fn === 0) continue;
		f1Sum += (2 * tp) / (2 * tp + fp + fn);
		f1Count++;
	}
	const aucs: number[] = [];
	for (let c = classes === 2 ? 1 : 0; c < classes; c++) {
		const auc = aucOf(
			actual.map((v) => v === c),
			probs.map((p) => p[c]),
		);
		if (auc !== null) aucs.push(auc);
	}
	return {
		accuracy: hits / actual.length,
		f1: f1Count ? f1Sum / f1Count : 0,
		auc: aucs.length ? aucs.reduce((a, b) => a + b, 0) / aucs.length : 0.5,
	};
};

const evaluate = (model: Scorable, data: Dataset) => {
	const rows = data.test.length ? data.test : data.train;
	const xs = sliceRows(data, rows);
	const actual = rows.map((row) => data.y[row]);
	const scores = rows.map((_, i) =>
		score(model, xs.subarray(i * data.width, (i + 1) * data.width)),
	);
	const counts = { trainRows: data.train.length, testRows: rows.length };
	if (model.task === "classification")
		return {
			...classificationMetrics(actual, scores, data.labels.length),
			classes: data.labels.length,
			...counts,
		};
	return {
		...regressionMetrics(
			actual,
			scores.map((s) => s[0]),
		),
		...counts,
	};
};

const treePrep = (data: Dataset, task: TrainingTask) => {
	const count = data.train.length;
	const x = sliceRows(data, data.train);
	const edges = buildEdges(x, count, data.width);
	const bins = binMatrix(x, count, data.width, edges);
	const y = Float64Array.from(data.train.map((row) => data.y[row]));
	return {
		count,
		x,
		edges,
		bins,
		y,
		classes: task === "classification" ? data.labels.length : 0,
	};
};

const baseOf = (
	data: Dataset,
	options: TrainingOptions,
	importances: ArrayLike<number>,
) => ({
	target: options.target,
	features: data.features,
	time: options.time ?? null,
	rows: data.rows,
	importances: normalized(importances),
});

const fitTrees = (
	algorithm: "tree" | "forest",
	task: "regression" | "classification" | "forecast",
	data: Dataset,
	options: TrainingOptions,
): TrainedModel => {
	const prep = treePrep(data, task);
	const rng = rngOf(options.seed ?? 42);
	const importance = new Float64Array(data.width);
	const forest = algorithm === "forest";
	const count = forest ? Math.max(1, Math.floor(options.trees ?? 50)) : 1;
	const classification = task === "classification";
	let mtry = data.width;
	if (forest)
		mtry = Math.max(
			1,
			classification
				? Math.round(Math.sqrt(data.width))
				: Math.floor(data.width / 3),
		);
	const trees: TreeData[] = [];
	for (let t = 0; t < count; t++) {
		const rows = new Int32Array(prep.count);
		for (let i = 0; i < prep.count; i++)
			rows[i] = forest ? Math.floor(rng() * prep.count) : i;
		trees.push(
			buildTree({
				bins: prep.bins,
				count: prep.count,
				width: data.width,
				edges: prep.edges,
				y: prep.y,
				classes: prep.classes,
				rows,
				maxDepth: Math.floor(options.maxDepth ?? (forest ? 12 : 8)),
				minLeaf: Math.max(1, Math.floor(options.minLeaf ?? (forest ? 1 : 2))),
				mtry,
				rng,
				importance,
			}),
		);
	}
	const common = {
		...baseOf(data, options, importance),
		task,
		labels: data.labels,
		metrics: {},
	};
	const model: TrainedModel = forest
		? { kind: "forest", ...common, trees }
		: { kind: "tree", ...common, tree: trees[0] };
	model.metrics = evaluate(model, data);
	return model;
};

const fitGbt = (
	task: "regression" | "classification" | "forecast",
	data: Dataset,
	options: TrainingOptions,
): TrainedModel => {
	const classification = task === "classification";
	if (classification && data.labels.length !== 2)
		throw new Error(
			"gradient boosting classification supports exactly two classes",
		);
	const prep = treePrep(data, "regression");
	const rng = rngOf(options.seed ?? 42);
	const importance = new Float64Array(data.width);
	const rounds = Math.max(1, Math.floor(options.trees ?? 100));
	const learningRate = options.learningRate ?? 0.1;
	const { count } = prep;
	const mean = prep.y.reduce((a, b) => a + b, 0) / count;
	const clipped = Math.min(1 - 1e-6, Math.max(1e-6, mean));
	const base = classification ? Math.log(clipped / (1 - clipped)) : mean;
	const raw = new Float64Array(count).fill(base);
	const probability = new Float64Array(count);
	const residual = new Float64Array(count);
	const trees: TreeData[] = [];
	const take = Math.max(2, Math.floor(count * 0.8));
	const order = Int32Array.from({ length: count }, (_, i) => i);
	for (let round = 0; round < rounds; round++) {
		for (let i = 0; i < count; i++) {
			if (classification) probability[i] = sigmoid(raw[i]);
			residual[i] = prep.y[i] - (classification ? probability[i] : raw[i]);
		}
		for (let i = 0; i < take; i++) {
			const pick = i + Math.floor(rng() * (count - i));
			const swap = order[i];
			order[i] = order[pick];
			order[pick] = swap;
		}
		const tree = buildTree({
			bins: prep.bins,
			count,
			width: data.width,
			edges: prep.edges,
			y: residual,
			classes: 0,
			rows: order.slice(0, take),
			maxDepth: Math.floor(options.maxDepth ?? 3),
			minLeaf: Math.max(1, Math.floor(options.minLeaf ?? 2)),
			mtry: data.width,
			rng,
			importance,
			leaf: classification
				? (idx, lo, hi) => {
						let num = 0;
						let den = 0;
						for (let i = lo; i < hi; i++) {
							num += residual[idx[i]];
							den += probability[idx[i]] * (1 - probability[idx[i]]);
						}
						return num / (den + 1e-9);
					}
				: undefined,
		});
		trees.push(tree);
		for (let i = 0; i < count; i++)
			raw[i] +=
				learningRate *
				tree.value[
					walk(tree, prep.x.subarray(i * data.width, (i + 1) * data.width))
				];
	}
	const model: TrainedModel = {
		kind: "gbt",
		...baseOf(data, options, importance),
		task,
		loss: classification ? "logistic" : "squared",
		labels: data.labels,
		base,
		learningRate,
		trees,
		metrics: {},
	};
	model.metrics = evaluate(model, data);
	return model;
};

const fitLogistic = (data: Dataset, options: TrainingOptions): TrainedModel => {
	const count = data.train.length;
	const { width } = data;
	const classes = data.labels.length;
	const { means, scales, z } = standardizeFlat(
		sliceRows(data, data.train),
		count,
		width,
	);
	const y = data.train.map((row) => data.y[row]);
	const weights = new Float64Array(classes * width);
	const bias = new Float64Array(classes);
	const gradW = new Float64Array(classes * width);
	const gradB = new Float64Array(classes);
	const logits = new Array<number>(classes);
	const rate = options.learningRate ?? 0.5;
	const iterations = Math.max(1, Math.floor(options.iterations ?? 300));
	for (let it = 0; it < iterations; it++) {
		gradW.fill(0);
		gradB.fill(0);
		for (let i = 0; i < count; i++) {
			for (let c = 0; c < classes; c++) {
				let sum = bias[c];
				for (let j = 0; j < width; j++)
					sum += weights[c * width + j] * z[i * width + j];
				logits[c] = sum;
			}
			const p = softmax(logits);
			for (let c = 0; c < classes; c++) {
				const g = p[c] - (y[i] === c ? 1 : 0);
				gradB[c] += g;
				for (let j = 0; j < width; j++)
					gradW[c * width + j] += g * z[i * width + j];
			}
		}
		for (let k = 0; k < weights.length; k++)
			weights[k] -= rate * (gradW[k] / count + 1e-4 * weights[k]);
		for (let c = 0; c < classes; c++) bias[c] -= (rate * gradB[c]) / count;
	}
	const importances = data.features.map((_, j) => {
		let sum = 0;
		for (let c = 0; c < classes; c++) sum += Math.abs(weights[c * width + j]);
		return sum;
	});
	const model: TrainedModel = {
		kind: "logistic",
		...baseOf(data, options, importances),
		task: "classification",
		labels: data.labels,
		means,
		scales,
		weights: Array.from(weights),
		bias: Array.from(bias),
		metrics: {},
	};
	model.metrics = evaluate(model, data);
	return model;
};

const fitKmeans = (data: Dataset, options: TrainingOptions): TrainedModel => {
	const count = data.train.length;
	const { width } = data;
	const k = Math.max(1, Math.min(count, Math.floor(options.k ?? 3)));
	const { means, scales, z } = standardizeFlat(data.x, count, width);
	const rng = rngOf(options.seed ?? 42);
	const maxIterations = Math.max(1, Math.floor(options.iterations ?? 100));
	const distance = (i: number, centers: Float64Array, c: number) => {
		let sum = 0;
		for (let j = 0; j < width; j++)
			sum += (z[i * width + j] - centers[c * width + j]) ** 2;
		return sum;
	};
	let best: {
		centers: Float64Array;
		inertia: number;
		sizes: number[];
		iterations: number;
	} | null = null;
	for (let restart = 0; restart < 3; restart++) {
		const centers = new Float64Array(k * width);
		const first = Math.floor(rng() * count);
		centers.set(z.subarray(first * width, (first + 1) * width), 0);
		const nearest = new Float64Array(count).fill(Number.POSITIVE_INFINITY);
		for (let c = 1; c < k; c++) {
			let totalDistance = 0;
			for (let i = 0; i < count; i++) {
				nearest[i] = Math.min(nearest[i], distance(i, centers, c - 1));
				totalDistance += nearest[i];
			}
			let target = rng() * totalDistance;
			let chosen = count - 1;
			for (let i = 0; i < count; i++) {
				target -= nearest[i];
				if (target <= 0) {
					chosen = i;
					break;
				}
			}
			centers.set(z.subarray(chosen * width, (chosen + 1) * width), c * width);
		}
		const assign = new Int32Array(count).fill(-1);
		const sizes = new Array<number>(k).fill(0);
		let iterations = 0;
		for (; iterations < maxIterations; iterations++) {
			let changed = false;
			sizes.fill(0);
			for (let i = 0; i < count; i++) {
				let pick = 0;
				let pickDistance = Number.POSITIVE_INFINITY;
				for (let c = 0; c < k; c++) {
					const d = distance(i, centers, c);
					if (d < pickDistance) {
						pickDistance = d;
						pick = c;
					}
				}
				if (assign[i] !== pick) changed = true;
				assign[i] = pick;
				sizes[pick]++;
			}
			if (!changed) break;
			const sums = new Float64Array(k * width);
			for (let i = 0; i < count; i++)
				for (let j = 0; j < width; j++)
					sums[assign[i] * width + j] += z[i * width + j];
			for (let c = 0; c < k; c++)
				if (sizes[c] > 0)
					for (let j = 0; j < width; j++)
						centers[c * width + j] = sums[c * width + j] / sizes[c];
		}
		let inertia = 0;
		for (let i = 0; i < count; i++) inertia += distance(i, centers, assign[i]);
		if (!best || inertia < best.inertia)
			best = { centers, inertia, sizes: [...sizes], iterations };
	}
	if (!best) throw new Error("k-means did not run");
	return {
		kind: "kmeans",
		...baseOf(data, options, []),
		target: "",
		task: "clustering",
		means,
		scales,
		centers: Array.from(best.centers),
		sizes: best.sizes,
		metrics: {
			inertia: best.inertia,
			clusters: k,
			iterations: best.iterations,
			trainRows: count,
		},
	};
};

const allowed: Record<TrainingTask, Algorithm[]> = {
	regression: ["linear", "tree", "forest", "gbt"],
	forecast: ["linear", "tree", "forest", "gbt"],
	classification: ["naive-bayes", "tree", "forest", "gbt", "logistic"],
	clustering: ["kmeans"],
};

export const trainModel = (
	task: TrainingTask,
	columns: string[],
	rows: unknown[][],
	options: TrainingOptions,
): TrainedModel => {
	if (!rows.length) throw new Error("the input dataset has no rows");
	const algorithm = options.algorithm ?? allowed[task][0];
	if (!allowed[task].includes(algorithm))
		throw new Error(`the ${algorithm} algorithm cannot train a ${task} model`);
	if (algorithm === "naive-bayes") return fitNaiveBayes(columns, rows, options);
	if (algorithm === "linear")
		return fitLinear(task as "regression", columns, rows, options);
	const data = prepare(task, columns, rows, options);
	if (algorithm === "kmeans") return fitKmeans(data, options);
	if (algorithm === "logistic") return fitLogistic(data, options);
	if (algorithm === "gbt") return fitGbt(task as "regression", data, options);
	return fitTrees(algorithm as "tree", task as "regression", data, options);
};

export const predict = (
	model: TrainedModel,
	input: Record<string, unknown>,
) => {
	if (model.kind === "naive-bayes") {
		const x = model.features.map((name) => numeric(input[name]));
		if (x.some((v) => v === null)) throw new Error("missing numeric feature");
		return predictClass(model, x as number[]);
	}
	if (model.kind !== "linear") {
		const x = model.features.map((name) => numeric(input[name]));
		if (x.some((v) => v === null)) throw new Error("missing numeric feature");
		const scores = score(model, x as number[]);
		if (model.task === "classification") return model.labels[argmax(scores)];
		return scores[0];
	}
	const x =
		model.task === "forecast"
			? [numeric(input[model.time ?? "index"])]
			: model.features.map((name) => numeric(input[name]));
	if (x.some((v) => v === null)) throw new Error("missing numeric feature");
	return (
		model.intercept +
		(x as number[]).reduce(
			(sum, v, j) =>
				sum + ((v - model.means[j]) / model.scales[j]) * model.weights[j],
			0,
		)
	);
};
