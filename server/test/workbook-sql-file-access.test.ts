import { expect, test } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { commitCsv, createDatasetAt } from "../lib/dataset-write";
import { dataDir, type Field, flush } from "../lib/store";
import { activeFiles } from "../query/executor";
import { runWorkbookCode } from "../lib/workbook-runtime";

const suffix = crypto.randomUUID().slice(0, 8);

const secretFile = async () => {
	const fields: Field[] = [
		{ name: "ssn", type: "STRING", nullable: true },
		{ name: "balance", type: "STRING", nullable: true },
	];
	const rid = createDatasetAt(`wbsql-secret-${suffix}`);
	commitCsv(rid, "master", "SNAPSHOT", "ssn,balance\n000-00-4321,424242\n", fields);
	await flush();
	const [file] = activeFiles(rid);
	const path = join(dataDir, file.location ?? "");
	if (!existsSync(path) && typeof file.content === "string") {
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, file.content);
	}
	return path;
};

test("workbook SQL cannot read dataset files off disk", async () => {
	const path = await secretFile();
	expect(existsSync(path)).toBe(true);
	for (const code of [
		`SELECT * FROM read_csv('${path}')`,
		`SELECT * FROM '${path}'`,
		`SELECT * FROM glob('${dataDir}/datasets/*/*/*/*.csv')`,
	])
		await expect(
			runWorkbookCode("SQL", code, "out", {
				input: { columns: ["a"], rows: [[1]] },
			}),
		).rejects.toThrow(/not allowed/);
});

test("workbook SQL still reads its declared inputs", async () => {
	const result = await runWorkbookCode(
		"SQL",
		"SELECT a, a * 2 AS doubled FROM input ORDER BY a",
		"out",
		{ input: { columns: ["a"], rows: [[1], [3]] } },
	);
	expect(result.table?.rows).toEqual([
		[1, 2],
		[3, 6],
	]);
});
