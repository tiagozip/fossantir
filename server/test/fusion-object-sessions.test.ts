import { expect, test } from "bun:test";
import { pg } from "../db";
import { dispatch, loadServices } from "../router";
import { create } from "../services/fusion";

const call = async (path: string, method = "GET", value?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const response = await dispatch(new Request(url, { method, ...(value ? { body: JSON.stringify(value), headers: { "content-type": "application/json" } } : {}) }), url, url.pathname);
	expect(response?.status).toBe(200);
	return response?.json();
};

const expression = {
	type: "expression",
	expression: {
		type: "BINARY_EXPRESSION",
		operation: "ADD",
		left: { type: "DECIMAL_LITERAL", value: "20" },
		right: { type: "DECIMAL_LITERAL", value: "22" },
	},
};

test("fusion object session updates invalidate and persist formula revisions", async () => {
	await loadServices();
	const rid = create("Object session refresh");
	const key = ":!!!9~0459session";
	await call(`/fusion/api/ot/artifact/_apply/${rid}?baseRevisionId=0`, "POST", [
		{ type: "addRow_V2", sheetId: "sheet1", newRows: [key], rowBefore: null, rowAfter: null },
		{ type: "addColumn_V3", sheetId: "sheet1", newColumns: [key], columnBefore: null, columnAfter: null },
		{ type: "setCell_V3", sheetId: "sheet1", cells: { [key]: { [key]: expression } } },
	]);
	const initial = await call(`/fusion/api/ot/artifact/_get/${rid}`);
	await call(`/ai-fde/api/objects/${rid}/sources/update`, "POST");
	const updated = await call(`/fusion/api/ot/artifact/_get/${rid}`);
	expect(updated.revisionId).toBeGreaterThan(initial.revisionId);
	await call(`/ai-fde/api/objects/${rid}/sources/update`, "POST");
	expect((await call(`/fusion/api/ot/artifact/_get/${rid}`)).revisionId).toBe(updated.revisionId);
	await call(`/ai-fde/api/objects/${rid}/sources/force-update`, "POST");
	const forced = await call(`/fusion/api/ot/artifact/_get/${rid}`);
	expect(forced.revisionId).toBeGreaterThan(updated.revisionId);
	expect(forced.object.sheets.sheet1.resultVersions[key][key]).toBeGreaterThan(updated.object.sheets.sheet1.resultVersions[key][key]);
	const [persisted] = await pg`select value from kv where namespace = 'fusion' and key = ${rid}`;
	expect(persisted.value.version).toBe(forced.revisionId);
	expect(persisted.value.sourcesRefreshedAt).toBeGreaterThan(0);
	expect(persisted.value.operations.at(-1).operation.invalidations).toEqual([{ type: "single", sheet: "sheet1", row: key, col: key }]);
	const missing = new URL("http://localhost/ai-fde/api/objects/ri.fusion.main.document.missing/sources/force-update");
	const missingResponse = await dispatch(new Request(missing, { method: "POST" }), missing, missing.pathname);
	expect(missingResponse?.status).toBe(404);
	expect((await missingResponse?.json())?.errorName).toBe("Fusion:DocumentNotFound");
});
