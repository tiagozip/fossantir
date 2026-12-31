import { expect, test } from "bun:test";
import { commitToBranch } from "../lib/code-repo";
import { commitCsv } from "../lib/dataset-write";
import { explicitEdges } from "../lib/dependency-graph";
import { branches, resources, schemaOf, txnsOf } from "../lib/store";
import { execute } from "../query/executor";
import { scan } from "../query/plan";
import build2 from "../services/build2";
import { datasetCode } from "../lib/dataset-code";
import { flush } from "../lib/store";
import transactionMetadata from "../services/transaction-metadata";
import "../services/code-transform-build";

const suffix = crypto.randomUUID().slice(0, 8);
const stamp = new Date().toISOString();
const input = `ri.foundry.main.dataset.sql-transform-input-${suffix}`;
const output = `ri.foundry.main.dataset.sql-transform-output-${suffix}`;
const repo = `ri.stemma.main.repository.sql-transform-${suffix}`;

for (const [rid, type] of [
	[input, "dataset"],
	[output, "dataset"],
	[repo, "code-repository"],
] as const) {
	resources.push({
		rid,
		name: rid.split(".").at(-1) as string,
		type,
		parent: null,
		createdBy: "test",
		createdAt: stamp,
		updatedAt: stamp,
	});
	if (type === "dataset")
		branches.push({
			id: "master",
			rid: `ri.foundry-catalog.main.branch.${crypto.randomUUID()}`,
			datasetRid: rid,
			parentBranchId: null,
			createdAt: stamp,
		});
}

commitCsv(
	input,
	"master",
	"SNAPSHOT",
	"category,amount\na,2\na,3\nb,7\n",
	[
		{ name: "category", type: "STRING", nullable: false },
		{ name: "amount", type: "INTEGER", nullable: false },
	],
);
await commitToBranch(
	repo,
	"master",
	"add SQL transform",
	new Map([
		[
			"transforms-sql/src/aggregate.sql",
			`CREATE TABLE \`${output}\` AS SELECT category, sum(amount) AS total FROM \`${input}\` GROUP BY category ORDER BY category`,
		],
	]),
);

const rowsOf = async () => (await execute(scan(output), { maxRows: 0 })).rows;

const buildOutput = async () => {
	const url = new URL("http://localhost/build2/api/manager/submitBuild");
	const response = await build2.handle({
		url,
		path: url.pathname,
		method: "POST",
		req: new Request(url, { method: "POST" }),
		body: async () => ({ datasetRids: [output], force: true }),
	});
	expect(response?.status).toBe(200);
	return response?.json();
};

test("builds a SQL transform committed in a code repository", async () => {
	const before = txnsOf(output).length;
	await buildOutput();
	expect(txnsOf(output)).toHaveLength(before + 1);
	expect(schemaOf(output)?.fields.map(({ name, type }) => [name, type])).toEqual([
		["category", "STRING"],
		["total", "LONG"],
	]);
	expect((await rowsOf()).map(([category, total]) => [category, Number(total)])).toEqual([
		["a", 5],
		["b", 7],
	]);
	expect(
		explicitEdges().some(
			(edge) => edge.dependent === output && edge.dependency === input,
		),
	).toBe(true);
});

test("a failed SQL transform does not replace the output snapshot", async () => {
	await commitToBranch(
		repo,
		"master",
		"add invalid transform",
		new Map([
			[
				"transforms-sql/src/aggregate.sql",
				`CREATE TABLE \`${output}\` AS SELECT missing_column FROM \`${input}\``,
			],
		]),
	);
	const before = txnsOf(output).length;
	const result = await buildOutput();
	expect(JSON.stringify(result)).toContain("FAILED");
	expect(txnsOf(output)).toHaveLength(before);
});

test("a build records the commit it ran, and later commits only change the latest code", async () => {
	const path = "transforms-sql/src/aggregate.sql";
	const source = (order: string) => `CREATE TABLE \`${output}\` AS SELECT category, sum(amount) AS total FROM \`${input}\` GROUP BY category ORDER BY category ${order}`;
	const ran = await commitToBranch(repo, "master", "sort down", new Map([[path, source("DESC")]]));
	await buildOutput();
	const transactionRid = txnsOf(output).at(-1)?.rid as string;
	const next = await commitToBranch(repo, "master", "sort up", new Map([[path, source("ASC")]]));
	expect(next.hash).not.toBe(ran.hash);
	const expected = { type: "stemmaCode", stemmaCode: { branch: "master", type: "sql", jobSpecLogicVersion: ran.hash, latestCode: source("ASC"), jobSpecCode: source("DESC"), filePath: path, codeRepoRid: repo } };
	expect(await datasetCode(output, ["master"])).toEqual(expected);
	await flush();
	const codeOf = async (datasetRid: string, txnRid?: string) => {
		const url = new URL("http://localhost/monocle/api/transaction/code");
		const response = await transactionMetadata.handle({ url, path: url.pathname, method: "POST", req: new Request(url, { method: "POST" }), body: async () => ({ datasetRid, branch: "master", txnRid }) });
		expect(response?.status).toBe(200);
		return response?.json();
	};
	expect(await codeOf(output, transactionRid)).toEqual(expected);
	expect((await codeOf(input, txnsOf(input).at(-1)?.rid)).type).toBe("uploaded");
	await buildOutput();
	expect((await datasetCode(output, ["master"])).stemmaCode).toMatchObject({ jobSpecLogicVersion: next.hash, jobSpecCode: source("ASC") });
	expect(await codeOf(output, transactionRid)).toEqual(expected);
});
