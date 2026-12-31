import { expect, test } from "bun:test";
import "./setup";
import { migrate } from "../db";
import { branches, files, now, resources, schemas, transactions } from "../lib/store";
import { runPipelineBuild } from "../services/pipeline-executor";
import taurus from "../services/taurus";

await migrate();

const req = (method: string, path: string, body?: unknown) => ({
	path,
	url: new URL(`http://localhost${path}`),
	method,
	req: new Request(`http://localhost${path}`, { method }),
	body: async () => body ?? {},
});

test("taurus workflow lifecycle", async () => {
	const create = await taurus.handle(
		req("POST", "/taurus/api/workflow", {
			inputs: [{ type: "dataset" }],
			outputs: [{ id: "out-1", outputId: "out-1" }],
		}),
	);
	expect(create?.status).toBe(200);
	const created = await create?.json();
	expect(created.workflowRid).toMatch(/^ri\.taurus\.main\.workflow\./);
	expect(created.workflow.version).toBe(1);

	const rid = created.workflowRid;

	const get = await taurus.handle(req("GET", `/taurus/api/workflow/${rid}`));
	expect(get?.status).toBe(200);
	const got = await get?.json();
	expect(got.workflow.rid).toBe(rid);

	const getOut = await taurus.handle(
		req("GET", `/taurus/api/workflow/${rid}/output/out-1/1`),
	);
	expect(getOut?.status).toBe(200);
	const gotOut = await getOut?.json();
	expect(gotOut.output.id).toBe("out-1");

	const put = await taurus.handle(
		req("PUT", `/taurus/api/workflow/${rid}`, {
			workflow: { inputs: [], outputs: [] },
		}),
	);
	expect(put?.status).toBe(200);
	const updated = await put?.json();
	expect(updated.workflow.version).toBe(2);
	expect(updated.workflow.inputs).toEqual([]);

	const del = await taurus.handle(req("DELETE", `/taurus/api/workflow/${rid}`));
	expect(del?.status).toBe(200);

	const getAfter = await taurus.handle(
		req("GET", `/taurus/api/workflow/${rid}`),
	);
	expect(getAfter?.status).toBe(404);
});

test("taurus workflows are listed as compass resources", async () => {
	const create = await taurus.handle(
		req("POST", "/taurus/api/workflow", {
			displayName: "Late shipments",
			parentFolderRid: "ri.compass.main.folder.rules",
			inputs: [],
			outputs: [],
		}),
	);
	expect(create?.status).toBe(200);
	const workflowRid = (await create?.json())?.workflowRid;
	const listed = resources.find((resource) => resource.rid === workflowRid);
	expect(listed?.name).toBe("Late shipments");
	expect(listed?.parent).toBe("ri.compass.main.folder.rules");

	await taurus.handle(
		req("PUT", `/taurus/api/workflow/${workflowRid}`, {
			workflow: { inputs: [], outputs: [] },
		}),
	);
	const get = await taurus.handle(req("GET", `/taurus/api/workflow/${workflowRid}`));
	expect(get?.status).toBe(200);
	expect((await get?.json())?.workflow).toMatchObject({
		version: 2,
		displayName: "Late shipments",
		parentFolderRid: "ri.compass.main.folder.rules",
	});
	expect(resources.find((resource) => resource.rid === workflowRid)).toMatchObject({
		name: "Late shipments",
		parent: "ri.compass.main.folder.rules",
	});

	const rename = await taurus.handle(
		req("PUT", `/taurus/api/workflow/${workflowRid}`, {
			workflow: { displayName: "Shipment exceptions" },
		}),
	);
	expect(rename?.status).toBe(200);
	expect(resources.find((resource) => resource.rid === workflowRid)?.name).toBe(
		"Shipment exceptions",
	);

	await taurus.handle(req("DELETE", `/taurus/api/workflow/${workflowRid}`));
	expect(resources.some((resource) => resource.rid === workflowRid)).toBe(
		false,
	);
});

test("taurus executes rules over a dataset input into the output dataset", async () => {
	const tag = crypto.randomUUID().slice(0, 8);
	const dataset = (name: string) => {
		const rid = `ri.foundry.main.dataset.rules-${tag}-${name}`;
		const ts = now();
		resources.push({ rid, name: `rules-${tag}-${name}`, type: "dataset", parent: null, createdBy: "test", createdAt: ts, updatedAt: ts });
		branches.push({ id: "master", rid: `ri.foundry-catalog.main.branch.rules-${tag}-${name}`, datasetRid: rid, parentBranchId: null, createdAt: ts });
		return rid;
	};
	const input = dataset("orders");
	const output = dataset("alerts");
	const txn = `ri.foundry.main.transaction.rules-${tag}`;
	const csv = "id,amount,status\n1,50,open\n2,500,open\n3,900,closed\n";
	transactions.push({ rid: txn, datasetRid: input, branchId: "master", status: "COMMITTED", type: "SNAPSHOT", startedAt: now(), closedAt: now() });
	files.push({ path: "orders.csv", datasetRid: input, transactionRid: txn, sizeBytes: csv.length, content: csv });
	schemas.push({ datasetRid: input, branchId: "master", fields: [{ name: "id", type: "INTEGER", nullable: false }, { name: "amount", type: "DOUBLE", nullable: false }, { name: "status", type: "STRING", nullable: false }] });

	const created = await (await taurus.handle(
		req("POST", "/taurus/api/workflow", {
			inputs: [{ type: "dataset", datasetRid: input }],
			outputs: [{ id: "alerts", definition: { type: "dataset", dataset: { rid: output } } }],
			rules: [
				{ id: "big", name: "Big open orders", logic: "and", conditions: [{ column: "amount", operator: "gt", value: 100 }, { column: "status", operator: "eq", value: "open" }] },
				{ id: "closed", name: "Closed", conditions: [{ column: "status", operator: "eq", value: "closed" }] },
				{ id: "off", enabled: false, conditions: [] },
			],
		}),
	))!.json();
	const rid = created.workflowRid;

	const run = await (await taurus.handle(req("POST", `/taurus/api/workflow/${rid}/execute`, {})))!.json();
	expect(run.status).toBe("SUCCEEDED");
	expect(run.matchesByRule).toEqual({ big: 1, closed: 1 });
	expect(run.outputs[0].rowCount).toBe(2);
	const written = files.find((f) => f.transactionRid === run.outputs[0].transactionRid);
	expect(written?.content).toContain("2,500,open,big,Big open orders");
	expect(written?.content).toContain("3,900,closed,closed,Closed");

	const built = await runPipelineBuild(output, "master");
	expect(built?.transactionRid).toBeDefined();

	await taurus.handle(req("PUT", `/taurus/api/workflow/${rid}`, { ...created.workflow, rules: [{ id: "bad", conditions: [{ column: "amount", operator: "nope", value: 1 }] }] }));
	const failed = await taurus.handle(req("POST", `/taurus/api/workflow/${rid}/execute`, {}));
	expect(failed!.status).toBe(400);
	expect((await failed!.json()).error).toContain("unsupported rule operator");

	const runs = await (await taurus.handle(req("GET", `/taurus/api/workflow/${rid}/runs`)))!.json();
	expect(runs.runs.map((r: { status: string }) => r.status)).toEqual(["FAILED", "SUCCEEDED", "SUCCEEDED"]);
});
