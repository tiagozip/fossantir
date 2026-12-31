import { afterAll, beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { attachPolicy, clearPolicies } from "../lib/rlp-eval";
import { branches, files, resources, schemas, transactions } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const datasetRid = `ri.foundry.main.dataset.policy-${suffix}`;
const txn = `ri.foundry.main.transaction.policy-${suffix}`;
let viewer: CurrentUser;

beforeAll(async () => {
	await loadServices();
	const user = await createUser({ username: `policy-viewer-${suffix}` });
	viewer = {
		id: user.id,
		username: user.username,
		displayName: user.username,
		email: "",
		isAdmin: false,
	};
	const at = new Date().toISOString();
	resources.push({
		rid: datasetRid,
		name: `policy-${suffix}`,
		type: "dataset",
		parent: "ri.compass.main.folder.0",
		createdBy: user.id,
		createdAt: at,
		updatedAt: at,
	});
	branches.push({
		id: "master",
		rid: `ri.foundry.main.branch.policy-${suffix}`,
		datasetRid,
		parentBranchId: null,
		createdAt: at,
	});
	transactions.push({
		rid: txn,
		datasetRid,
		branchId: "master",
		type: "SNAPSHOT",
		status: "COMMITTED",
		startedAt: at,
		closedAt: at,
	});
	const content = "id,salary\n1,900001\n2,900002\n";
	files.push({
		datasetRid,
		transactionRid: txn,
		path: "part-0.csv",
		content,
		sizeBytes: content.length,
	});
	schemas.push({
		datasetRid,
		branchId: "master",
		fields: [
			{ name: "id", type: "INTEGER", nullable: false },
			{ name: "salary", type: "INTEGER", nullable: false },
		],
	});
	attachPolicy(datasetRid, "gps:view", {
		condition: { type: "false" },
		columnPolicies: { salary: { type: "false" } },
	});
});

afterAll(() => {
	clearPolicies(datasetRid);
});

const call = async (method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers: data === undefined ? {} : { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	const response = await userContext.run(viewer, () =>
		dispatch(req, url, url.pathname),
	);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return { status: response.status, body: await response.text() };
};

test("schema inference does not hand back rows a policy hides", async () => {
	const inferred = await call(
		"POST",
		`/foundry-schema-inference/api/datasets/${datasetRid}/branches/master/schema`,
	);
	expect(inferred.body).not.toContain("900001");
	const validated = await call(
		"POST",
		`/foundry-schema-inference/api/datasets/${datasetRid}/branches/master/validate`,
	);
	expect(validated.body).not.toContain("900001");
});

test("dataset stats do not expose values a policy hides", async () => {
	const path = `/foundry-stats/api/stats/datasets/${datasetRid}/branches/master`;
	await call("POST", path);
	for (let i = 0; i < 40; i++) {
		const polled = await call("GET", path);
		if (!polled.body.includes('"status":"PENDING"') && !polled.body.includes('"status":"RUNNING"')) {
			expect(polled.body).not.toContain("900001");
			expect(polled.body).not.toContain("900002");
			return;
		}
		await Bun.sleep(25);
	}
	throw new Error("stats never finished");
});
