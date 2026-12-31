import { expect, test } from "bun:test";
import { buildRuns } from "../lib/build-runs";
import { setDependencies } from "../lib/dependency-graph";
import { branches, now, resources, transactions } from "../lib/store";
import build2, {
	type BuildGraphExec,
	resolveBuildGraph,
	runBuildGraph,
} from "../services/build2";

const tag = Math.random().toString(36).slice(2, 8);

const dataset = (name: string) => {
	const rid = `ri.foundry.main.dataset.dag-${tag}-${name}`;
	const ts = now();
	resources.push({
		rid,
		name: `dag-${tag}-${name}`,
		type: "dataset",
		parent: null,
		createdBy: "test",
		createdAt: ts,
		updatedAt: ts,
	});
	branches.push({
		id: "master",
		rid: `ri.foundry-catalog.main.branch.dag-${tag}-${name}`,
		datasetRid: rid,
		parentBranchId: null,
		createdAt: ts,
	});
	return rid;
};

let txnCounter = 0;
const commit = (datasetRid: string) => {
	txnCounter += 1;
	const rid = `ri.foundry.main.transaction.dag-${tag}-${txnCounter}`;
	transactions.push({
		rid,
		datasetRid,
		branchId: "master",
		status: "COMMITTED",
		type: "SNAPSHOT",
		startedAt: now(),
		closedAt: now(),
	});
	return rid;
};

const diamond = async () => {
	const [a, b, c, d] = ["a", "b", "c", "d"].map(dataset);
	await setDependencies(b, [{ rid: a }]);
	await setDependencies(c, [{ rid: a }]);
	await setDependencies(d, [{ rid: b }, { rid: c }]);
	commit(a);
	return { a, b, c, d };
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const recorder = (failing: string[] = []) => {
	const started: string[] = [];
	const finished: string[] = [];
	let active = 0;
	let peak = 0;
	const calls = new Map<string, number>();
	const exec: BuildGraphExec = async (rid) => {
		calls.set(rid, (calls.get(rid) ?? 0) + 1);
		started.push(rid);
		active += 1;
		peak = Math.max(peak, active);
		await sleep(25);
		active -= 1;
		if (failing.includes(rid)) throw new Error(`boom ${rid}`);
		finished.push(rid);
		return { transactionRid: commit(rid) };
	};
	return { exec, started, finished, calls, peak: () => peak };
};

test("diamond graph runs in dependency order with parallel middle", async () => {
	const { a, b, c, d } = await diamond();
	const rec = recorder();
	const { runs } = await runBuildGraph([d], {
		includeUpstream: true,
		exec: rec.exec,
	});
	expect(runs.map((r) => r.status)).toEqual([
		"SUCCEEDED",
		"SUCCEEDED",
		"SUCCEEDED",
		"SUCCEEDED",
	]);
	expect(rec.started[0]).toBe(a);
	expect(rec.started.at(-1)).toBe(d);
	expect(new Set(rec.started.slice(1, 3))).toEqual(new Set([b, c]));
	expect(rec.finished.indexOf(a)).toBeLessThan(rec.started.indexOf(b));
	expect(rec.finished.indexOf(b)).toBeLessThan(rec.started.indexOf(d));
	expect(rec.finished.indexOf(c)).toBeLessThan(rec.started.indexOf(d));
	expect(rec.peak()).toBe(2);
});

test("concurrency cap of one serializes independent jobs", async () => {
	const { d } = await diamond();
	const rec = recorder();
	await runBuildGraph([d], {
		includeUpstream: true,
		concurrency: 1,
		exec: rec.exec,
	});
	expect(rec.peak()).toBe(1);
});

test("resolveBuildGraph expands upstream only when asked", async () => {
	const { a, b, c, d } = await diamond();
	expect(resolveBuildGraph([d]).order).toEqual([d]);
	const full = resolveBuildGraph([d], true);
	expect(new Set(full.order)).toEqual(new Set([a, b, c, d]));
	expect(full.order[0]).toBe(a);
	expect(full.order.at(-1)).toBe(d);
	expect(full.cyclic).toEqual([]);
});

test("second build skips everything and force rebuilds", async () => {
	const { d } = await diamond();
	const first = recorder();
	await runBuildGraph([d], { includeUpstream: true, exec: first.exec });
	const second = recorder();
	const { runs } = await runBuildGraph([d], {
		includeUpstream: true,
		exec: second.exec,
	});
	expect(second.started).toEqual([]);
	expect(runs.every((r) => r.status === "SUCCEEDED" && r.skipped)).toBe(true);
	const forced = recorder();
	await runBuildGraph([d], {
		includeUpstream: true,
		force: true,
		exec: forced.exec,
	});
	expect(forced.started.length).toBe(4);
});

test("changed input rebuilds only its dependents", async () => {
	const { a, b, c, d } = await diamond();
	const e = dataset("e");
	await setDependencies(e, [{ rid: c }]);
	const first = recorder();
	await runBuildGraph([d, e], { includeUpstream: true, exec: first.exec });
	const x = dataset("x");
	await setDependencies(b, [{ rid: a }, { rid: x }]);
	commit(x);
	const rec = recorder();
	const { runs } = await runBuildGraph([d, e], {
		includeUpstream: true,
		exec: rec.exec,
	});
	expect(new Set(rec.started)).toEqual(new Set([x, b, d]));
	const skipped = runs.filter((r) => r.skipped).map((r) => r.datasetRid);
	expect(new Set(skipped)).toEqual(new Set([a, c, e]));
});

test("failure cancels downstream jobs with a reason", async () => {
	const { a, b, c, d } = await diamond();
	const rec = recorder([b]);
	const { runs } = await runBuildGraph([d], {
		includeUpstream: true,
		exec: rec.exec,
	});
	const byDataset = new Map(runs.map((r) => [r.datasetRid, r]));
	expect(byDataset.get(a)?.status).toBe("SUCCEEDED");
	expect(byDataset.get(b)?.status).toBe("FAILED");
	expect(byDataset.get(b)?.error).toContain("boom");
	expect(byDataset.get(c)?.status).toBe("SUCCEEDED");
	expect(byDataset.get(d)?.status).toBe("CANCELED");
	expect(byDataset.get(d)?.cancelReason).toContain("failed");
	expect(rec.started).not.toContain(d);
});

test("retries rerun a failing job before giving up", async () => {
	const a = dataset("retry");
	const calls: number[] = [];
	const { runs } = await runBuildGraph([a], {
		retries: 2,
		exec: async () => {
			calls.push(calls.length + 1);
			if (calls.length < 3) throw new Error("flaky");
			return { transactionRid: commit(a) };
		},
	});
	expect(calls.length).toBe(3);
	expect(runs[0].status).toBe("SUCCEEDED");
	expect(runs[0].attempts).toBe(3);
	const failing = await runBuildGraph([a], {
		force: true,
		retries: { [a]: 1 },
		exec: async () => {
			throw new Error("always");
		},
	});
	expect(failing.runs[0].status).toBe("FAILED");
	expect(failing.runs[0].attempts).toBe(2);
});

test("canceling a running build cancels waiting jobs", async () => {
	const { a, d } = await diamond();
	const gate = Promise.withResolvers<void>();
	const entered = Promise.withResolvers<void>();
	const started: string[] = [];
	const pending = runBuildGraph([d], {
		includeUpstream: true,
		exec: async (rid) => {
			started.push(rid);
			entered.resolve();
			await gate.promise;
			return { transactionRid: commit(rid) };
		},
	});
	await Promise.race([entered.promise, pending]);
	const running = buildRuns.find(
		(r) => r.datasetRid === a && r.status === "RUNNING",
	);
	expect(running).toBeDefined();
	const url = new URL(
		`http://localhost/build2/api/builds/${encodeURIComponent(running?.buildRid ?? "")}/abort`,
	);
	const res = await build2.handle({
		req: new Request(url, { method: "POST" }),
		url,
		path: url.pathname,
		method: "POST",
		body: async () => ({}),
	});
	expect(res?.status).toBe(204);
	gate.resolve();
	const { runs } = await pending;
	expect(runs[0].transactionRid).toBeUndefined();
	expect(started.length).toBe(1);
	expect(runs.every((r) => r.status === "CANCELED")).toBe(true);
	expect(runs.at(-1)?.cancelReason).toBeDefined();
});

test("submitBuild route runs targets as one ordered graph", async () => {
	const { a, b } = await diamond();
	const url = new URL("http://localhost/build2/api/manager/submitBuild");
	const payload = { datasetRids: [b, a], branch: "master", force: true };
	const res = await build2.handle({
		req: new Request(url, { method: "POST" }),
		url,
		path: url.pathname,
		method: "POST",
		body: async () => payload,
	});
	const out = (await res?.json()) as {
		builds: { jobs: { datasetRid: string; dependsOn: string[] }[] }[];
	};
	expect(out.builds.map((x) => x.jobs[0].datasetRid)).toEqual([a, b]);
	expect(out.builds[1].jobs[0].dependsOn).toEqual([a]);
});
