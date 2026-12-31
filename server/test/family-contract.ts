import { expect, test } from "bun:test";
import { createConnector, sync } from "../lib/connectors";
import { previewRows } from "../lib/dataset-rows";
import { familyKind, resetState, resolveConfig } from "../lib/family/core";
import { schemaOf } from "../lib/store";

export type Contract = {
	kindId: string;
	config: () => Record<string, unknown>;
	table: string;
	columns: string[];
	rowCount: number;
	firstName?: [column: string, value: string];
	incremental?: { column: string; grow: () => Promise<void> | void };
};

const resolved = (id: string, config: Record<string, unknown>) =>
	resolveConfig(kindOf(id), config);

const kindOf = (id: string) => {
	const kind = familyKind(id);
	if (!kind) throw new Error(`family kind missing: ${id}`);
	return kind;
};

export const familyContract = (c: Contract) => {
	test(`${c.kindId}: test connection`, async () => {
		expect(await kindOf(c.kindId).test(resolved(c.kindId, c.config()))).toBeString();
	});

	test(`${c.kindId}: explore lists the table and infer returns its columns`, async () => {
		const kind = kindOf(c.kindId);
		const walk = async (path: string, depth = 0): Promise<string[]> => {
			const entries = await kind.explore(resolved(c.kindId, c.config()), path);
			const names = entries.filter((e) => e.kind !== "directory").map((e) => e.path);
			if (depth > 2) return names;
			for (const dir of entries.filter((e) => e.kind === "directory"))
				names.push(...(await walk(dir.path, depth + 1)));
			return names;
		};
		const found = await walk("");
		expect(found).toContain(c.table);
		const columns = await kind.infer(resolved(c.kindId, c.config()), { table: c.table });
		expect(columns.map((col) => col.name)).toEqual(c.columns);
	});

	test(`${c.kindId}: preview and full sync materialize a dataset`, async () => {
		const kind = kindOf(c.kindId);
		const sample = await kind.read(
			resolved(c.kindId, { ...c.config(), table: c.table }),
			{ limit: 1, cursor: null, incremental: false },
		);
		expect(sample.rows).toHaveLength(1);
		const connector = createConnector({
			name: `${c.kindId} contract`,
			kind: c.kindId as never,
			config: { ...c.config(), table: c.table },
		});
		if (!connector) throw new Error("connector was not created");
		const result = await sync(connector);
		expect(result.rowCount).toBe(c.rowCount);
		expect(schemaOf(result.datasetRid)?.fields.map((f) => f.name)).toEqual(
			c.columns,
		);
		const rows = await previewRows(result.datasetRid, 100);
		expect(rows.rows).toHaveLength(c.rowCount);
		if (c.firstName) {
			const idx = c.columns.indexOf(c.firstName[0]);
			expect(rows.rows[0][idx]).toBe(c.firstName[1]);
		}
	});

	if (c.incremental) {
		const inc = c.incremental;
		test(`${c.kindId}: incremental sync only fetches new rows`, async () => {
			const kind = kindOf(c.kindId);
			const config = {
				...c.config(),
				table: c.table,
				incrementalColumn: inc.column,
			};
			await resetState(kind, config);
			const connector = createConnector({
				name: `${c.kindId} incremental`,
				kind: c.kindId as never,
				config,
			});
			if (!connector) throw new Error("connector was not created");
			expect((await sync(connector)).rowCount).toBe(c.rowCount);
			expect((await sync(connector)).rowCount).toBe(c.rowCount);
			await inc.grow();
			expect((await sync(connector)).rowCount).toBe(c.rowCount + 1);
			await resetState(kind, config);
		});
	}
};
