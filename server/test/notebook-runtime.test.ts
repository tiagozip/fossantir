import { beforeAll, expect, test } from "bun:test";
import { migrate } from "../db";
import { filesAt } from "../lib/code-repo";
import {
	branches,
	byRid,
	files,
	resources,
	schemas,
	transactions,
} from "../lib/store";
import type { Service } from "../router";
import containers, { containerProxyResponse } from "../services/code-workspaces";
import bootstrapper from "../services/repository-bootstrapper";
import stemma from "../services/stemma";

beforeAll(async () => {
	await migrate();
});

const call = async (service: Service, path: string, method = "GET", data?: unknown) => {
	const url = new URL(`http://localhost:7196${service.prefix}${path}`);
	const req = new Request(url, {
		method,
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	const response = await service.handle({
		req,
		url,
		path: url.pathname,
		method,
		body: () => req.json(),
	});
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};

const folder = "ri.compass.main.folder.proj-demo";

const seedDataset = (name: string) => {
	const rid = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
	const ts = new Date().toISOString();
	const txn = `ri.foundry-catalog.main.transaction.${crypto.randomUUID()}`;
	const csv = "city,sales\nlisbon,3\nporto,5\nlisbon,4\n";
	resources.push({
		rid,
		name,
		type: "dataset",
		parent: folder,
		createdBy: "test",
		createdAt: ts,
		updatedAt: ts,
	});
	branches.push({
		id: "master",
		rid: `ri.foundry.main.branch.${crypto.randomUUID()}`,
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
		fields: [
			{ name: "city", type: "STRING", nullable: true },
			{ name: "sales", type: "LONG", nullable: true },
		],
	});
	return rid;
};

const workspace = async () => {
	const repo = await (
		await call(stemma, "/repos", "POST", {
			name: `nb-${crypto.randomUUID()}`,
			parentRid: folder,
		})
	).json();
	await call(bootstrapper, `/repos/${repo.rid}/bootstrap`, "POST", {
		parentTemplateId: "jupyter-workspaces",
	});
	const created = await (
		await call(containers, "/containers", "POST", {
			name: "notebook workspace",
			imageType: "JUPYTER",
			repositoryRid: repo.rid,
			parentRid: folder,
		})
	).json();
	const deployment = await (
		await call(containers, `/containers/${created.rid}/deployments?branch=master`, "POST")
	).json();
	return { repo, deployment };
};

type ProxyBody = {
	ok: boolean;
	error?: string;
	notebookRid?: string;
	cells: Array<{ ok: boolean; stdout: string; result?: string; error?: string }>;
	published: Array<{
		name: string;
		datasetRid: string;
		transactionRid: string;
		created: boolean;
	}>;
};

const proxy = async (deployment: { url: string }, action: string, body: unknown) => {
	const base = new URL(deployment.url);
	const url = new URL(`${base.pathname}/${action}${base.search}`, base.origin);
	const response = await containerProxyResponse(
		url,
		new Request(url, { method: "POST", body: JSON.stringify(body) }),
	);
	return { status: response?.status, body: (await response?.json()) as ProxyBody };
};

test("notebook cells share state, read datasets and publish outputs as datasets", async () => {
	const sourceName = `nb-sales-${crypto.randomUUID().slice(0, 8)}`;
	seedDataset(sourceName);
	const outName = `nb-totals-${crypto.randomUUID().slice(0, 8)}`;
	const { deployment } = await workspace();
	const cells = [
		`rows = read_dataset("${sourceName}")\nprint(len(rows))`,
		"totals = {}\nfor r in rows:\n    totals[r['city']] = totals.get(r['city'], 0) + r['sales']\nsorted(totals.items())",
		`publish_dataset("${outName}", [{"city": k, "total": v} for k, v in sorted(totals.items())])`,
	];
	const { status, body } = await proxy(deployment, "execute", { cells });
	expect(status).toBe(200);
	expect(body.ok).toBe(true);
	expect(body.cells[0].stdout).toBe("3\n");
	expect(body.cells[1].result).toBe("[('lisbon', 7), ('porto', 5)]");
	expect(body.published).toHaveLength(1);
	const [out] = body.published;
	expect(out.created).toBe(true);
	expect(byRid(out.datasetRid)?.parent).toBe(folder);
	expect(files.find((f) => f.transactionRid === out.transactionRid)?.content).toBe(
		"city,total\nlisbon,7\nporto,5\n",
	);
	expect(
		schemas.find((s) => s.datasetRid === out.datasetRid)?.fields.map((f) => f.type),
	).toEqual(["STRING", "LONG"]);

	const again = await proxy(deployment, "execute", {
		cells: [
			`rows = read_dataset("${out.datasetRid}")\npublish_dataset("${outName}", rows[:1])\nrows[0]`,
		],
	});
	expect(again.body.cells[0].result).toBe("{'city': 'lisbon', 'total': 7}");
	expect(again.body.published[0].datasetRid).toBe(out.datasetRid);
	expect(again.body.published[0].created).toBe(false);
});

test("a failing cell stops the run and reports the traceback", async () => {
	const { deployment } = await workspace();
	const { body } = await proxy(deployment, "execute", {
		cells: ["x = 1", "read_dataset('no-such-dataset')", "print('never')"],
	});
	expect(body.ok).toBe(false);
	expect(body.cells).toHaveLength(2);
	expect(body.cells[1].error).toContain("dataset not found: no-such-dataset");
	expect(body.published).toEqual([]);
});

test("saving a notebook commits the ipynb and registers a notebook resource", async () => {
	const { repo, deployment } = await workspace();
	const saved = await proxy(deployment, "save", {
		path: "analysis.ipynb",
		cells: ["print(1)\nprint(2)"],
	});
	expect(saved.body.ok).toBe(true);
	const notebook = JSON.parse(filesAt(repo.rid, "master").get("analysis.ipynb") ?? "{}");
	expect(notebook.nbformat).toBe(4);
	expect(notebook.cells[0].source).toEqual(["print(1)\n", "print(2)"]);
	const resource = byRid(saved.body.notebookRid ?? "");
	expect(resource?.type).toBe("jupyter-notebook");
	expect(resource?.parent).toBe(folder);
	const bad = await proxy(deployment, "save", { path: "notes.txt", cells: [] });
	expect(bad.status).toBe(400);
});
