import { expect, setDefaultTimeout, test } from "bun:test";
import {
	algorithmOfTrainerType,
	type Algorithm,
	predict,
	taskOfTrainerType,
	trainModel,
	type TrainedModel,
} from "../lib/model-training";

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

setDefaultTimeout(120000);

const cpuMs =() => {
	const usage = process.cpuUsage();
	return (usage.user + usage.system) / 1000;
};

const gauss =(rng: () => number) =>
	Math.sqrt(-2 * Math.log(rng() + 1e-12)) * Math.cos(2 * Math.PI * rng());

const regressionSet = (n: number, width: number, seed: number) => {
	const rng = rngOf(seed);
	const columns = [...Array.from({ length: width }, (_, j) => `f${j}`), "y"];
	const rows = Array.from({ length: n }, () => {
		const x = Array.from({ length: width }, () => rng() * 4 - 2);
		const y =
			3 * x[0] + (x[1] > 0 ? 4 : -4) + x[2] * x[2] + 0.1 * gauss(rng);
		return [...x, y];
	});
	return { columns, rows };
};

const classificationSet = (n: number, width: number, seed: number) => {
	const rng = rngOf(seed);
	const columns = [...Array.from({ length: width }, (_, j) => `f${j}`), "label"];
	const rows = Array.from({ length: n }, () => {
		const x = Array.from({ length: width }, () => rng() * 4 - 2);
		const label = x[0] + x[1] > 0 ? "yes" : "no";
		return [...x, label];
	});
	return { columns, rows };
};

const clusterSet = (seed: number) => {
	const rng = rngOf(seed);
	const centers = [
		[0, 0],
		[8, 8],
		[-8, 8],
	];
	const rows = Array.from({ length: 300 }, (_, i) => {
		const c = centers[i % 3];
		return [c[0] + gauss(rng) * 0.5, c[1] + gauss(rng) * 0.5, i % 3];
	});
	return { columns: ["a", "b", "truth"], rows };
};

const roundTrip = (model: TrainedModel) =>
	JSON.parse(JSON.stringify(model)) as TrainedModel;

const sameJson = (a: unknown, b: unknown) =>
	expect(JSON.stringify(a)).toBe(JSON.stringify(b));

const regressors: [Algorithm, number][] = [
	["tree", 0.85],
	["forest", 0.9],
	["gbt", 0.9],
];

for (const [algorithm, threshold] of regressors)
	test(`${algorithm} regression reaches r2 ${threshold}`, () => {
		const { columns, rows } = regressionSet(1500, 6, 7);
		const options = { target: "y", algorithm, seed: 3, trees: 40 };
		const model = trainModel("regression", columns, rows, options);
		expect(model.kind).toBe(algorithm);
		expect(model.metrics.r2).toBeGreaterThan(threshold);
		expect(model.metrics.rmse).toBeLessThan(2);
		const importances = (model as { importances: number[] }).importances;
		expect(importances).toHaveLength(6);
		expect(importances.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 6);
		expect(importances[0] + importances[1]).toBeGreaterThan(0.5);
		const again = trainModel("regression", columns, rows, options);
		sameJson(model, again);
		const restored = roundTrip(model);
		sameJson(restored, model);
		const probe = Object.fromEntries(
			columns.slice(0, 6).map((name, j) => [name, j === 0 ? 1.5 : j === 1 ? 1 : 0.2]),
		);
		expect(predict(restored, probe)).toBe(predict(model, probe));
		expect(Math.abs((predict(model, probe) as number) - 8.54)).toBeLessThan(2.5);
	});

const classifiers: [Algorithm, number][] = [
	["tree", 0.9],
	["forest", 0.93],
	["gbt", 0.93],
	["logistic", 0.95],
];

for (const [algorithm, threshold] of classifiers)
	test(`${algorithm} classification reaches accuracy ${threshold}`, () => {
		const { columns, rows } = classificationSet(1500, 5, 11);
		const options = { target: "label", algorithm, seed: 5, trees: 40 };
		const model = trainModel("classification", columns, rows, options);
		expect(model.kind).toBe(algorithm);
		expect(model.metrics.accuracy).toBeGreaterThan(threshold);
		expect(model.metrics.f1).toBeGreaterThan(threshold - 0.05);
		expect(model.metrics.auc).toBeGreaterThan(0.95);
		sameJson(model, trainModel("classification", columns, rows, options));
		const restored = roundTrip(model);
		const hit = { f0: 1.5, f1: 1.5, f2: 0, f3: 0, f4: 0 };
		const miss = { f0: -1.5, f1: -1.5, f2: 0, f3: 0, f4: 0 };
		expect(predict(restored, hit)).toBe("yes");
		expect(predict(restored, miss)).toBe("no");
		expect(predict(model, hit)).toBe(predict(restored, hit));
	});

test("different seeds change a forest", () => {
	const { columns, rows } = regressionSet(400, 4, 1);
	const a = trainModel("regression", columns, rows, {
		target: "y",
		algorithm: "forest",
		seed: 1,
		trees: 5,
	});
	const b = trainModel("regression", columns, rows, {
		target: "y",
		algorithm: "forest",
		seed: 2,
		trees: 5,
	});
	expect(JSON.stringify(a)).not.toBe(JSON.stringify(b));
});

test("multiclass tree and forest separate three classes", () => {
	const { rows } = clusterSet(9);
	const labelled = rows.map((row) => [row[0], row[1], `c${row[2]}`]);
	for (const algorithm of ["tree", "forest", "logistic"] as const) {
		const model = trainModel("classification", ["a", "b", "label"], labelled, {
			target: "label",
			algorithm,
			seed: 1,
		});
		expect(model.metrics.accuracy).toBeGreaterThan(0.95);
		expect(model.metrics.auc).toBeGreaterThan(0.95);
	}
});

test("gradient boosting classification rejects more than two classes", () => {
	const { rows } = clusterSet(9);
	const labelled = rows.map((row) => [row[0], row[1], `c${row[2]}`]);
	expect(() =>
		trainModel("classification", ["a", "b", "label"], labelled, {
			target: "label",
			algorithm: "gbt",
		}),
	).toThrow("two classes");
});

test("k-means recovers three well separated clusters", () => {
	const { columns, rows } = clusterSet(4);
	const model = trainModel("clustering", columns, rows, {
		target: "",
		features: ["a", "b"],
		k: 3,
		seed: 2,
	});
	expect(model.kind).toBe("kmeans");
	if (model.kind !== "kmeans") return;
	expect([...model.sizes].sort()).toEqual([100, 100, 100]);
	const restored = roundTrip(model);
	const ids = [
		predict(restored, { a: 0.1, b: -0.2 }),
		predict(restored, { a: 8.2, b: 7.9 }),
		predict(restored, { a: -7.8, b: 8.1 }),
	];
	expect(new Set(ids).size).toBe(3);
	expect(predict(restored, { a: 0, b: 0 })).toBe(ids[0]);
	expect(predict(model, { a: 8, b: 8 })).toBe(ids[1]);
	sameJson(
		model,
		trainModel("clustering", columns, rows, {
			target: "",
			features: ["a", "b"],
			k: 3,
			seed: 2,
		}),
	);
});

test("tree forecast follows a stepped series", () => {
	const rows = Array.from({ length: 200 }, (_, i) => [i, i < 100 ? 5 : 20]);
	const model = trainModel("forecast", ["t", "y"], rows, {
		target: "y",
		time: "t",
		algorithm: "tree",
	});
	expect(predict(model, { t: 20 })).toBeCloseTo(5, 6);
	expect(predict(model, { t: 150 })).toBeCloseTo(20, 6);
});

test("default algorithms and signatures stay backward compatible", () => {
	const { columns, rows } = regressionSet(200, 3, 2);
	expect(trainModel("regression", columns, rows, { target: "y" }).kind).toBe("linear");
	const classes = classificationSet(200, 3, 2);
	expect(
		trainModel("classification", classes.columns, classes.rows, { target: "label" }).kind,
	).toBe("naive-bayes");
	expect(taskOfTrainerType("TABULAR_REGRESSION")).toBe("regression");
	expect(taskOfTrainerType("TABULAR_CLASSIFICATION")).toBe("classification");
	expect(taskOfTrainerType("TIME_SERIES")).toBe("forecast");
	expect(taskOfTrainerType("LLM_FINETUNING")).toBeUndefined();
	expect(taskOfTrainerType(undefined)).toBeUndefined();
	expect(taskOfTrainerType("RANDOM_FOREST_CLASSIFICATION")).toBe("classification");
	expect(algorithmOfTrainerType("XGBOOST_REGRESSION")).toBe("gbt");
	expect(algorithmOfTrainerType("K_MEANS")).toBe("kmeans");
	expect(taskOfTrainerType("KMEANS")).toBe("clustering");
	expect(() =>
		trainModel("regression", columns, rows, { target: "y", algorithm: "logistic" }),
	).toThrow("cannot train");
});

test("5000 rows by 20 features trains every learner in under 5 seconds", () => {
	const regression = regressionSet(5000, 20, 21);
	const classification = classificationSet(5000, 20, 21);
	for (const algorithm of ["tree", "forest", "gbt"] as const) {
		const started = cpuMs();
		trainModel("regression", regression.columns, regression.rows, {
			target: "y",
			algorithm,
		});
		expect(cpuMs() - started).toBeLessThan(5000);
	}
	for (const algorithm of ["tree", "forest", "gbt", "logistic"] as const) {
		const started = cpuMs();
		trainModel("classification", classification.columns, classification.rows, {
			target: "label",
			algorithm,
		});
		expect(cpuMs() - started).toBeLessThan(5000);
	}
	const started = cpuMs();
	trainModel("clustering", regression.columns, regression.rows, {
		target: "",
		k: 5,
	});
	expect(cpuMs() - started).toBeLessThan(5000);
});
