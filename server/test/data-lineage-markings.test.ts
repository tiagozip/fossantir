import { expect, test } from "bun:test";
import { pg } from "../db";
import { commitToBranch } from "../lib/code-repo";
import { commitCsv } from "../lib/dataset-write";
import { currentUser } from "../lib/current-user";
import { markingsOf, missingMarkings } from "../lib/markings-enforce";
import { branches, byRid, flush, now, resources, transactions } from "../lib/store";
import { execute } from "../query/executor";
import { scan } from "../query/plan";
import type { Service } from "../router";
import build2, { runBuildGraph, startRun } from "../services/build2";
import eddie from "../services/eddie";
import markingService from "../services/markings";
import "../services/code-transform-build";

const dataset = (name: string, markings: string[] = [], parent: string | null = null) => {
	const rid = `ri.foundry.main.dataset.marking-build-${crypto.randomUUID()}`;
	resources.push({ rid, name, type: "dataset", parent, markings, createdBy: "test", createdAt: now(), updatedAt: now() });
	branches.push({ id: "master", rid: `${rid}.master`, datasetRid: rid, parentBranchId: null, createdAt: now() });
	return rid;
};
const call = async (service: Service, path: string, payload: unknown) => {
	const url = new URL(path, "http://localhost");
	const response = await service.handle({ path, url, method: "POST", req: new Request(url, { method: "POST" }), body: async () => payload });
	expect(response?.status).toBe(200);
	if (!response) throw new Error(`Unhandled ${path}`);
	return response.json();
};
const createMarkings = async (...labels: string[]) => {
	const base = "/multipass/api/authz/markings/categories";
	const category = await call(markingService, `${base}/v2`, { displayName: `Build labels ${crypto.randomUUID()}` });
	const ids: string[] = [];
	for (const displayName of labels) {
		const result = await call(markingService, `${base}/${category.category.id}/markings/v2`, { displayName, principalIdsToGrant: [currentUser().id] });
		ids.push(result.marking.id as string);
	}
	return ids;
};
const pipeline = async (input: string, output: string) => {
	const created = await call(eddie, "/eddie/api/pipelines-v2/create-with-initial-display", { name: "marking propagation" });
	await call(eddie, `/eddie/api/pipelines-v2/${created.pipeline.rid}/sandboxes/${created.initialSandbox.id}/push`, {
		snapshot: { transforms: [{ id: "positive", type: "filter", input, column: "value", op: "gt", value: 0 }], targets: [{ datasetRid: output, input: "positive" }] },
		display: {}, unitTests: [], message: "save graph",
	});
};

test("builds propagate inherited markings through derived datasets and persist access restrictions", async () => {
	const [inherited, source, own, ignored, added] = await createMarkings("inherited", "source", "own", "ignored", "added");
	const parent = `ri.compass.main.folder.${crypto.randomUUID()}`;
	resources.push({ rid: parent, name: "restricted", type: "folder", parent: null, markings: [inherited], createdBy: "test", createdAt: now(), updatedAt: now() });
	const input = dataset("input", [source], parent);
	const middle = dataset("middle", [own]);
	const output = dataset("output");
	const unrelated = dataset("unrelated", [ignored]);
	commitCsv(input, "master", "SNAPSHOT", "value\n-1\n2\n3\n", [{ name: "value", type: "INTEGER" }]);
	await pipeline(input, middle);
	await pipeline(middle, output);
	const middleRun = await startRun(middle, "master");
	expect(middleRun.error ?? middleRun.status).toBe("SUCCEEDED");
	const outputRun = await startRun(output, "master");
	expect(outputRun.error ?? outputRun.status).toBe("SUCCEEDED");
	expect(new Set(markingsOf(output))).toEqual(new Set([source, inherited, own]));
	expect(markingsOf(output)).not.toContain(ignored);
	expect(markingsOf(unrelated)).toEqual([ignored]);
	expect((await execute(scan(output), { maxRows: 0 })).rows).toHaveLength(2);
	expect(await missingMarkings({ id: `outsider-${crypto.randomUUID()}` }, output)).toContain(source);
	await runBuildGraph([output], { includeUpstream: true });
	const resource = byRid(input);
	if (!resource) throw new Error("input missing");
	resource.markings = [...(resource.markings ?? []), added];
	const rebuilt = await runBuildGraph([output], { includeUpstream: true });
	expect(rebuilt.runs.every((run) => run.status === "SUCCEEDED" && run.skipped)).toBe(true);
	expect(markingsOf(output)).toContain(added);
	await flush();
	const [row] = await pg`select metadata from resources where rid = ${output}`;
	expect(new Set(row.metadata.markings)).toEqual(new Set(markingsOf(output)));
});

test("build2 dataset build endpoint commits data with propagated markings", async () => {
	const [secret] = await createMarkings("endpoint secret");
	const input = dataset("endpoint-input", [secret]);
	const output = dataset("endpoint-output");
	commitCsv(input, "master", "SNAPSHOT", "value\n2\n", [{ name: "value", type: "INTEGER" }]);
	await pipeline(input, output);
	const result = await call(build2, "/build2/api/manager/runDatasetBuild/branches/master", { datasetRid: output });
	expect(result.builds[0].status).toBe("SUCCEEDED");
	expect(markingsOf(output)).toEqual([secret]);
	expect((await execute(scan(output), { maxRows: 0 })).rows).toHaveLength(1);
	await flush();
	const [row] = await pg`select metadata from resources where rid = ${output}`;
	expect(row.metadata.markings).toEqual([secret]);
});

test("python repository builds union input markings without marking unrelated or failed outputs", async () => {
	const [leftSecret, rightSecret, ownSecret] = await createMarkings("left", "right", "own");
	const left = dataset("left", [leftSecret]);
	const right = dataset("right", [rightSecret]);
	const output = dataset("joined", [ownSecret]);
	const broken = dataset("broken");
	for (const input of [left, right]) commitCsv(input, "master", "SNAPSHOT", "value\n2\n", [{ name: "value", type: "INTEGER" }]);
	const repo = `ri.stemma.main.repository.${crypto.randomUUID()}`;
	resources.push({ rid: repo, name: "marking transforms", type: "code-repository", parent: null, createdBy: "test", createdAt: now(), updatedAt: now() });
	await commitToBranch(repo, "master", "add transforms", new Map([["jobs.py", `from transforms.api import transform_df, Input, Output
@transform_df(Output("${output}"), left=Input("${left}"), right=Input("${right}"))
def compute(left, right):
    return left.union(right)
@transform_df(Output("${broken}"), left=Input("${left}"))
def fail(left):
    raise ValueError("broken transform")
`]]));
	const outputRun = await startRun(output, "master");
	expect(outputRun.error ?? outputRun.status).toBe("SUCCEEDED");
	expect(new Set(markingsOf(output))).toEqual(new Set([leftSecret, rightSecret, ownSecret]));
	expect((await execute(scan(output), { maxRows: 0 })).rows).toHaveLength(2);
	expect((await startRun(broken, "master")).status).toBe("FAILED");
	expect(markingsOf(broken)).toEqual([]);
	expect(transactions.filter((txn) => txn.datasetRid === broken)).toEqual([]);
});
