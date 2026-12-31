import { afterAll, expect, test } from "bun:test";
import { trainModel } from "../lib/model-training";
import {
	computeMetrics,
	registerModelArtifact,
	removeSubmission,
	submissions,
	transition,
} from "../lib/objectives";
import {
	branches,
	files,
	now,
	resources,
	schemas,
	transactions,
} from "../lib/store";
import type { Ctx } from "../router";
import foundryml from "../services/foundryml";

const call = async (path: string, method: string, body?: unknown) => {
	const url = new URL(`http://localhost/foundry-ml/api${path}`);
	const ctx: Ctx = {
		path: url.pathname,
		url,
		method,
		req: new Request(url, { method }),
		body: async () => body,
	};
	return (await foundryml.handle(ctx)) as Response;
};

const created: string[] = [];

const seedDataset = (name: string, header: string[], rows: unknown[][]) => {
	const rid = `ri.foundry.main.dataset.${name}`;
	const ts = now();
	const txn = `ri.foundry-catalog.main.transaction.${name}`;
	const csv = `${[header, ...rows].map((row) => row.join(",")).join("\n")}\n`;
	resources.push({
		rid,
		name,
		type: "dataset",
		parent: null,
		createdBy: "test",
		createdAt: ts,
		updatedAt: ts,
	});
	branches.push({
		id: "master",
		rid: `ri.foundry-catalog.main.branch.${name}`,
		datasetRid: rid,
		parentBranchId: null,
		createdAt: ts,
	});
	transactions.push({
		rid: txn,
		datasetRid: rid,
		branchId: "master",
		status: "COMMITTED",
		type: "SNAPSHOT",
		startedAt: ts,
		closedAt: ts,
	});
	files.push({
		path: "data.csv",
		datasetRid: rid,
		transactionRid: txn,
		sizeBytes: csv.length,
		content: csv,
	});
	schemas.push({
		datasetRid: rid,
		branchId: "master",
		fields: header.map((column) => ({
			name: column,
			type: column === "label" ? "STRING" : "DOUBLE",
			nullable: false,
		})),
	});
	created.push(rid);
	return rid;
};

afterAll(() => {
	for (const rid of created) {
		const keep = <T extends { rid?: string; datasetRid?: string }>(list: T[]) => {
			for (let i = list.length - 1; i >= 0; i--)
				if (list[i].rid === rid || list[i].datasetRid === rid) list.splice(i, 1);
		};
		keep(resources);
		keep(branches);
		keep(transactions);
		keep(files);
		keep(schemas);
	}
});

const newObjective = async (name: string) =>
	(await (
		await call("/objectives/v1/create", "POST", {
			objectiveName: name,
			parentResource: "ri.compass.main.folder.root",
		})
	).json()) as string;

const base = (objectiveRid: string) =>
	`/objectives/v1/objective/${objectiveRid}`;

const configure = (objectiveRid: string, body: Record<string, unknown>) =>
	call(`${base(objectiveRid)}/configuration/v2`, "POST", body);

const submit = async (
	objectiveRid: string,
	name: string,
	modelVersionRid: string,
) =>
	(await (
		await call(`${base(objectiveRid)}/submissions/modelVersion`, "POST", {
			name,
			modelRid: "ri.models.main.model.eval",
			modelVersionRid,
		})
	).json()).rid as string;

const evaluate = async (objectiveRid: string, rid: string) =>
	(await (
		await call(`${base(objectiveRid)}/submissions/${rid}/evaluate`, "POST")
	).json()) as {
		status: string;
		metrics: Record<string, number>;
		error: string | null;
	};

type Entry = { rank: number; submission: { rid: string } };

test("regression objective ranks submissions by r2 and applies the threshold", async () => {
	const rows = Array.from({ length: 20 }, (_, i) => [
		i,
		i % 4,
		3 * i + 2 * (i % 4) + 1,
	]);
	const dataset = seedDataset("obj_eval_reg", ["a", "b", "y"], rows);
	const columns = ["a", "b", "y"];
	registerModelArtifact(
		"ri.models.main.model-version.good",
		trainModel("regression", columns, rows, {
			target: "y",
			features: ["a", "b"],
		}),
	);
	registerModelArtifact(
		"ri.models.main.model-version.weak",
		trainModel("regression", columns, rows, { target: "y", features: ["b"] }),
	);
	const objectiveRid = await newObjective("Regression objective");
	expect(
		(
			await configure(objectiveRid, {
				task: "regression",
				metric: "r2",
				evaluationDatasetRid: dataset,
				targetColumn: "y",
			})
		).status,
	).toBe(200);
	expect(
		(
			await configure(objectiveRid, {
				task: "regression",
				metric: "accuracy",
				evaluationDatasetRid: dataset,
				targetColumn: "y",
			})
		).status,
	).toBe(400);
	const check = await (
		await call(`${base(objectiveRid)}/checks/v2`, "POST", {
			metric: "r2",
			threshold: 0.9,
		})
	).json();
	expect(check.comparator).toBe("GTE");

	const weakRid = await submit(
		objectiveRid,
		"weak model",
		"ri.models.main.model-version.weak",
	);
	const goodRid = await submit(
		objectiveRid,
		"good model",
		"ri.models.main.model-version.good",
	);
	const pending = await (
		await call(`${base(objectiveRid)}/submissions/${goodRid}/v4`, "GET")
	).json();
	expect(pending.status).toBe("PENDING");
	expect(
		await (await call(`${base(objectiveRid)}/submissions/count`, "GET")).json(),
	).toBe(2);

	const weak = await evaluate(objectiveRid, weakRid);
	const good = await evaluate(objectiveRid, goodRid);
	expect(good.status).toBe("PASSED");
	expect(good.metrics.r2).toBeGreaterThan(0.99);
	expect(good.metrics.rmse).toBeLessThan(0.01);
	expect(weak.status).toBe("FAILED");
	expect(weak.metrics.r2).toBeLessThan(0.9);

	const board = await (
		await call(`${base(objectiveRid)}/submissions/leaderboard`, "GET")
	).json();
	expect(
		board.entries.map((entry: Entry) => [entry.rank, entry.submission.rid]),
	).toEqual([
		[1, goodRid],
		[2, weakRid],
	]);
	const byRmse = await (
		await call(
			`${base(objectiveRid)}/submissions/leaderboard?metric=rmse`,
			"GET",
		)
	).json();
	expect(byRmse.entries[0].submission.rid).toBe(goodRid);
	const passingOnly = await (
		await call(
			`${base(objectiveRid)}/submissions/leaderboard?passingOnly=true`,
			"GET",
		)
	).json();
	expect(
		passingOnly.entries.map((entry: Entry) => entry.submission.rid),
	).toEqual([goodRid]);

	const results = await (
		await call(`${base(objectiveRid)}/submissions/${weakRid}/checks/v2`, "GET")
	).json();
	expect(results[0].passed).toBe(false);
});

test("status transitions reject invalid moves and archiving drops a submission from the leaderboard", async () => {
	const rows = [
		[1, 2],
		[2, 4],
		[3, 6],
		[4, 8],
	];
	const dataset = seedDataset("obj_eval_trans", ["a", "y"], rows);
	registerModelArtifact(
		"ri.models.main.model-version.trans",
		trainModel("regression", ["a", "y"], rows, {
			target: "y",
			features: ["a"],
		}),
	);
	const objectiveRid = await newObjective("Transition objective");
	await configure(objectiveRid, {
		task: "regression",
		metric: "rmse",
		evaluationDatasetRid: dataset,
		targetColumn: "y",
	});
	const rid = await submit(
		objectiveRid,
		"t",
		"ri.models.main.model-version.trans",
	);
	const submission = submissions.find((item) => item.rid === rid);
	if (!submission) throw new Error("missing submission");
	expect(() => transition(submission, "PASSED")).toThrow();
	expect((await evaluate(objectiveRid, rid)).status).toBe("PASSED");
	expect((await evaluate(objectiveRid, rid)).status).toBe("PASSED");
	expect(() => transition(submission, "FAILED")).toThrow();

	expect(
		(await call(`${base(objectiveRid)}/submissions/${rid}`, "DELETE")).status,
	).toBe(204);
	const board = await (
		await call(`${base(objectiveRid)}/submissions/leaderboard`, "GET")
	).json();
	expect(board.entries).toEqual([]);
	const hidden = await (
		await call(`${base(objectiveRid)}/submissions/v4`, "GET")
	).json();
	expect(hidden.values).toEqual([]);
	const shown = await (
		await call(
			`${base(objectiveRid)}/submissions/v4?includeArchived=true`,
			"GET",
		)
	).json();
	expect(shown.values).toHaveLength(1);
	expect(() => transition(submission, "EVALUATING")).toThrow();
	removeSubmission(submission);
	expect(
		(await call(`${base(objectiveRid)}/submissions/${rid}/v4`, "GET")).status,
	).toBe(404);
});

test("evaluation errors are recorded and classification metrics are computed", async () => {
	const rows = [
		[1, 1, "low"],
		[2, 1, "low"],
		[1, 2, "low"],
		[9, 8, "high"],
		[8, 9, "high"],
		[9, 9, "high"],
	];
	const dataset = seedDataset("obj_eval_class", ["a", "b", "label"], rows);
	registerModelArtifact(
		"ri.models.main.model-version.class",
		trainModel("classification", ["a", "b", "label"], rows, {
			target: "label",
			features: ["a", "b"],
		}),
	);
	const objectiveRid = await newObjective("Classification objective");
	await configure(objectiveRid, {
		task: "classification",
		metric: "accuracy",
		evaluationDatasetRid: dataset,
		targetColumn: "label",
		positiveLabel: "high",
	});
	await call(`${base(objectiveRid)}/checks`, "POST", {
		metric: "accuracy",
		threshold: 0.9,
	});
	await call(`${base(objectiveRid)}/checks`, "POST", {
		metric: "auc",
		threshold: 0.9,
	});
	const rid = await submit(
		objectiveRid,
		"clf",
		"ri.models.main.model-version.class",
	);
	const result = await evaluate(objectiveRid, rid);
	expect(result.status).toBe("PASSED");
	expect(result.metrics).toEqual({ accuracy: 1, f1: 1, auc: 1 });

	const missing = await submit(
		objectiveRid,
		"ghost",
		"ri.models.main.model-version.ghost",
	);
	const errored = await evaluate(objectiveRid, missing);
	expect(errored.status).toBe("ERRORED");
	expect(errored.error).toContain("could not score");
});

test("submission search filters, sorts and pages", async () => {
	const rows = [
		[1, 2],
		[2, 4],
		[3, 6],
	];
	const dataset = seedDataset("obj_eval_search", ["a", "y"], rows);
	registerModelArtifact(
		"ri.models.main.model-version.search",
		trainModel("regression", ["a", "y"], rows, {
			target: "y",
			features: ["a"],
		}),
	);
	const objectiveRid = await newObjective("Search objective");
	await configure(objectiveRid, {
		task: "regression",
		metric: "rmse",
		evaluationDatasetRid: dataset,
		targetColumn: "y",
	});
	await call(`${base(objectiveRid)}/checks`, "POST", {
		metric: "rmse",
		threshold: 0.5,
	});
	const rids: string[] = [];
	for (const name of ["alpha", "beta", "gamma", "delta", "alphabet"])
		rids.push(
			await submit(objectiveRid, name, "ri.models.main.model-version.search"),
		);
	await evaluate(objectiveRid, rids[0]);
	await evaluate(objectiveRid, rids[1]);

	const search = async (body: unknown) =>
		(await (
			await call(`${base(objectiveRid)}/submissions/search/v3`, "POST", body)
		).json()) as {
			total: number;
			values: { name: string }[];
			nextPageToken: string | null;
		};
	expect(
		(await search({ text: "alpha", sortBy: "name" })).values.map(
			(v) => v.name,
		),
	).toEqual(["alpha", "alphabet"]);
	expect((await search({ statuses: ["PASSED"] })).total).toBe(2);
	expect((await search({ statuses: ["PENDING"] })).total).toBe(3);
	expect((await search({ passed: true })).total).toBe(2);
	expect((await search({ modelRid: "other" })).total).toBe(0);
	const first = await search({ sortBy: "name", pageSize: 2 });
	expect(first.values.map((v) => v.name)).toEqual(["alpha", "alphabet"]);
	expect(first.nextPageToken).toBe("2");
	const last = await search({ sortBy: "name", pageSize: 2, pageToken: "4" });
	expect(last.values.map((v) => v.name)).toEqual(["gamma"]);
	expect(last.nextPageToken).toBeNull();
	const newest = await search({ sortBy: "createdAt", descending: true });
	expect(newest.values[0].name).toBe("alphabet");

	const legacy = await (
		await call(
			`${base(objectiveRid)}/submissions/v4?pageSize=3&submissionName=a`,
			"GET",
		)
	).json();
	expect(legacy.values).toHaveLength(3);
	expect(legacy.nextPageToken).toBe("3");
});

test("objective search pages when asked and keeps the legacy shape otherwise", async () => {
	for (const name of ["page one", "page two", "page three"])
		await newObjective(name);
	const legacy = await (
		await call("/objectives/search/v1", "POST", { text: "page " })
	).json();
	expect(Object.keys(legacy).sort()).toEqual([
		"objectiveRids",
		"searchLimitHit",
	]);
	const paged = await (
		await call("/objectives/search/v1", "POST", { text: "page ", pageSize: 2 })
	).json();
	expect(paged.objectiveRids).toHaveLength(2);
	expect(paged.nextPageToken).toBe("2");
});

test("unknown objectives return 404 and metrics are pure", async () => {
	expect(
		(await call("/objectives/v1/objective/ri.nope/submissions/count", "GET"))
			.status,
	).toBe(404);
	const metrics = computeMetrics(
		{
			task: "regression",
			metric: "rmse",
			evaluationDatasetRid: "x",
			targetColumn: "y",
		},
		[1, 2, 3],
		[1, 2, 4],
	);
	expect(metrics.rmse).toBeCloseTo(Math.sqrt(1 / 3), 6);
	expect(metrics.r2).toBeCloseTo(0.5, 6);
});
