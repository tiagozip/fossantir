import { expect, test } from "bun:test";
import { transactions } from "../lib/store";
import type { Ctx } from "../router";
import foundryDataProxy from "../services/foundry-data-proxy";

const call = async (
	method: string,
	path: string,
	init?: RequestInit,
	jsonBody?: unknown,
) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, { method, ...init });
	const ctx: Ctx = {
		req,
		url,
		path: url.pathname,
		method,
		body: async () => (jsonBody !== undefined ? jsonBody : req.json()),
	};
	const res = await foundryDataProxy.handle(ctx);
	if (!res) throw new Error(`unhandled ${method} ${path}`);
	return res;
};

test("GET /foundry-data-proxy/api/dataproxy/tables lists datasets with schemas and filters", async () => {
	const allRes = await call("GET", "/foundry-data-proxy/api/dataproxy/tables");
	expect(allRes.status).toBe(200);
	const allTables = (await allRes.json()) as Array<{
		rid: string;
		datasetRid: string;
		name: string;
		tableName: string;
		path: string;
		branchId: string;
		foundrySchema?: { fieldSchemaList: Array<{ name: string; type: string }> };
	}>;
	expect(Array.isArray(allTables)).toBe(true);
	expect(allTables.length).toBeGreaterThan(0);
	const flights = allTables.find(
		(t) => t.datasetRid === "ri.foundry.main.dataset.flights",
	);
	expect(flights).toBeDefined();
	expect(flights?.name).toBe("flights");
	expect(flights?.branchId).toBe("master");
	expect(flights?.foundrySchema?.fieldSchemaList.length).toBeGreaterThan(0);

	const filteredRes = await call(
		"GET",
		"/foundry-data-proxy/api/dataproxy/tables?branchId=master&tableNamePattern=%25flight%25&includeSchema=false",
	);
	expect(filteredRes.status).toBe(200);
	const filtered = (await filteredRes.json()) as Array<{
		datasetRid: string;
		name: string;
		foundrySchema?: unknown;
	}>;
	expect(
		filtered.some((t) => t.datasetRid === "ri.foundry.main.dataset.flights"),
	).toBe(true);
	expect(
		filtered.every((t) => t.name.toLowerCase().includes("flight")),
	).toBe(true);
	expect(filtered[0]?.foundrySchema).toBeUndefined();

	const missingBranchRes = await call(
		"GET",
		"/foundry-data-proxy/api/dataproxy/tables?branchId=nonexistent-branch",
	);
	expect(missingBranchRes.status).toBe(200);
	expect(await missingBranchRes.json()).toEqual([]);
});

test("POST /foundry-data-proxy/api/dataproxy/datasets/{rid}/transactions/{txn} multipart putFiles and concatenation", async () => {
	const datasetRid = "ri.foundry.main.dataset.flights";
	const txnRid = `ri.foundry.main.transaction.putfiles-test-${crypto.randomUUID()}`;
	transactions.push({
		rid: txnRid,
		datasetRid,
		branchId: "master",
		status: "OPEN",
		type: "APPEND",
		startedAt: new Date().toISOString(),
		closedAt: null,
	});

	const form = new FormData();
	form.append("file", new File(["a,b\n1,2\n"], "part-a.csv"));
	form.append("nested/part-b.csv", new Blob(["a,b\n3,4\n"]));

	const putRes = await call(
		"POST",
		`/foundry-data-proxy/api/dataproxy/datasets/${datasetRid}/transactions/${txnRid}`,
		{ body: form },
	);
	expect(putRes.status).toBe(204);

	const getARes = await call(
		"GET",
		`/foundry-data-proxy/api/dataproxy/datasets/${datasetRid}/transactions/${txnRid}/part-a.csv`,
	);
	expect(getARes.status).toBe(200);
	expect(await getARes.text()).toBe("a,b\n1,2\n");

	const getBRes = await call(
		"GET",
		`/foundry-data-proxy/api/dataproxy/datasets/${datasetRid}/transactions/${txnRid}/nested/part-b.csv`,
	);
	expect(getBRes.status).toBe(200);
	expect(await getBRes.text()).toBe("a,b\n3,4\n");

	const conflictForm = new FormData();
	conflictForm.append("file", new File(["a,b\n9,9\n"], "part-a.csv"));
	const conflictRes = await call(
		"POST",
		`/foundry-data-proxy/api/dataproxy/datasets/${datasetRid}/transactions/${txnRid}?overwrite=false`,
		{ body: conflictForm },
	);
	expect(conflictRes.status).toBe(400);

	const overwriteRes = await call(
		"POST",
		`/foundry-data-proxy/api/dataproxy/datasets/${datasetRid}/transactions/${txnRid}?overwrite=true`,
		{ body: conflictForm },
	);
	expect(overwriteRes.status).toBe(204);

	const updatedARes = await call(
		"GET",
		`/foundry-data-proxy/api/dataproxy/datasets/${datasetRid}/transactions/${txnRid}/part-a.csv`,
	);
	expect(await updatedARes.text()).toBe("a,b\n9,9\n");

	const concatStartRes = await call(
		"POST",
		`/foundry-data-proxy/api/concatenation-tasks/datasets/${datasetRid}/transactions/${txnRid}/start`,
		undefined,
		{
			sourcePaths: ["part-a.csv", "nested/part-b.csv"],
			destinationPath: "combined.csv",
		},
	);
	expect(concatStartRes.status).toBe(200);
	const { concatenationTaskId } = (await concatStartRes.json()) as {
		concatenationTaskId: string;
	};
	expect(concatenationTaskId).toContain("concatenation-task");

	const statusRes = await call(
		"GET",
		`/foundry-data-proxy/api/concatenation-tasks/tasks/${concatenationTaskId}/status-report`,
	);
	expect(statusRes.status).toBe(200);
	const statusBody = (await statusRes.json()) as {
		status: { type: string };
	};
	expect(statusBody.status.type).toBe("success");

	const combinedRes = await call(
		"GET",
		`/foundry-data-proxy/api/dataproxy/datasets/${datasetRid}/transactions/${txnRid}/combined.csv`,
	);
	expect(combinedRes.status).toBe(200);
	expect(await combinedRes.text()).toBe("a,b\n9,9\na,b\n3,4\n");
});

test("binary files upload and download byte for byte through putFile and putFiles", async () => {
	const datasetRid = "ri.foundry.main.dataset.flights";
	const txnRid = `ri.foundry.main.transaction.binary-test-${crypto.randomUUID()}`;
	transactions.push({
		rid: txnRid,
		datasetRid,
		branchId: "master",
		status: "OPEN",
		type: "APPEND",
		startedAt: new Date().toISOString(),
		closedAt: null,
	});
	const png = new Uint8Array([
		0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff, 0xfe, 0x80,
	]);
	const put = await call(
		"POST",
		`/foundry-data-proxy/api/dataproxy/datasets/${datasetRid}/transactions/${txnRid}/putFile?logicalPath=img/a.png`,
		{ body: png },
	);
	expect(put.status).toBe(204);
	const form = new FormData();
	form.append("file", new File([png.slice().reverse()], "b.bin"));
	const putMany = await call(
		"POST",
		`/foundry-data-proxy/api/dataproxy/datasets/${datasetRid}/transactions/${txnRid}`,
		{ body: form },
	);
	expect(putMany.status).toBe(204);
	const got = await call(
		"GET",
		`/foundry-data-proxy/api/dataproxy/datasets/${datasetRid}/transactions/${txnRid}/img/a.png`,
	);
	expect(got.status).toBe(200);
	expect(got.headers.get("content-length")).toBe(String(png.byteLength));
	expect(new Uint8Array(await got.arrayBuffer())).toEqual(png);
	const gotMany = await call(
		"GET",
		`/foundry-data-proxy/api/dataproxy/datasets/${datasetRid}/transactions/${txnRid}/b.bin`,
	);
	expect(new Uint8Array(await gotMany.arrayBuffer())).toEqual(
		png.slice().reverse(),
	);
});

test("GET .../preview and POST /dataproxy/query and /dataproxy/queryWithFallbacks return foundrySchema and rows", async () => {
	const datasetRid = "ri.foundry.main.dataset.flights";
	const previewRes = await call(
		"GET",
		`/foundry-data-proxy/api/dataproxy/datasets/${datasetRid}/branches/master/preview`,
	);
	expect(previewRes.status).toBe(200);
	const preview = (await previewRes.json()) as {
		foundrySchema: { fieldSchemaList: Array<{ name: string; type: string }> };
		isTruncated: boolean;
		columns: string[];
		rows: unknown[][];
	};
	expect(preview.foundrySchema.fieldSchemaList.length).toBeGreaterThan(0);
	expect(preview.isTruncated).toBe(false);
	expect(preview.rows.length).toBeGreaterThan(0);

	const sqlQueryRes = await call(
		"POST",
		"/foundry-data-proxy/api/dataproxy/query?defaultBranchId=master&dialect=SPARK",
		undefined,
		{ query: "SELECT origin, dest FROM flights LIMIT 2" },
	);
	expect(sqlQueryRes.status).toBe(200);
	const sqlQuery = (await sqlQueryRes.json()) as {
		foundrySchema: { fieldSchemaList: Array<{ name: string; type: string }> };
		rows: unknown[][];
	};
	expect(sqlQuery.foundrySchema.fieldSchemaList.map((f) => f.name)).toEqual([
		"origin",
		"dest",
	]);
	expect(sqlQuery.rows.length).toBe(2);

	const fallbackRes = await call(
		"POST",
		"/foundry-data-proxy/api/dataproxy/queryWithFallbacks?fallbackBranchIds=master",
		undefined,
		{ query: "SELECT origin FROM flights LIMIT 1" },
	);
	expect(fallbackRes.status).toBe(200);
	const fallback = (await fallbackRes.json()) as {
		foundrySchema: { fieldSchemaList: Array<{ name: string; type: string }> };
		rows: unknown[][];
	};
	expect(fallback.foundrySchema.fieldSchemaList[0]?.name).toBe("origin");
	expect(fallback.rows.length).toBe(1);
});

test("GET /foundry-data-proxy/api/web/dataproxy/datasets/{rid}/branches/{branchName}/csvs handles /web/ rewrite, includeBom, includeColumnNames, and Content-Disposition", async () => {
	const datasetRid = "ri.foundry.main.dataset.flights";
	const webCsvRes = await call(
		"GET",
		`/foundry-data-proxy/api/web/dataproxy/datasets/${datasetRid}/branches/master/csvs?includeColumnNames=true&includeBom=true`,
	);
	expect(webCsvRes.status).toBe(200);
	expect(webCsvRes.headers.get("content-type")).toBe("text/csv; charset=utf-8");
	expect(webCsvRes.headers.get("content-disposition")).toContain(
		"filename*=UTF-8''flights.csv",
	);
	const rawBytes = new Uint8Array(await webCsvRes.arrayBuffer());
	expect(Array.from(rawBytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
	const webCsvText = new TextDecoder("utf-8", { ignoreBOM: true }).decode(
		rawBytes,
	);
	expect(webCsvText.startsWith("\uFEFFflight_id,origin,dest,delay_min,date\n")).toBe(
		true,
	);

	const noHeaderRes = await call(
		"GET",
		`/foundry-data-proxy/api/dataproxy/datasets/${datasetRid}/branches/master/csv?includeColumnNames=false`,
	);
	expect(noHeaderRes.status).toBe(200);
	const noHeaderText = await noHeaderRes.text();
	expect(noHeaderText.startsWith("1,JFK,LAX,12,2026-10-25\n")).toBe(true);
});
