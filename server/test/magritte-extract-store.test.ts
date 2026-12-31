import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const call = async (method: string, path: string, data?: unknown, status = 200) => {
	const url = new URL(`http://localhost/magritte-coordinator/api${path}`);
	const response = await dispatch(new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	}), url, url.pathname);
	expect(response).toBeDefined();
	expect(response!.status).toBe(status);
	return response!.json();
};

test("extract CRUD shares the runner registry, pages by source, and retains version history", async () => {
	const sourceId = `ri.magritte.main.source.${crypto.randomUUID()}`;
	const first = await call("POST", "/extract-store/extract", { sourceId, datasetId: "dataset-a", extractName: "orders", extractConfig: { sourceAdapter: { type: "csv", path: "orders.csv" } } });
	const second = await call("POST", "/extract-store/extract", { sourceId, datasetId: "dataset-b", extractName: "lines" });
	const other = await call("POST", "/extract-store/extract", { sourceId: "other", datasetId: "dataset-c", extractName: "other" });
	expect((await call("GET", `/extract-store/extract/${first}`)).extractConfig.sourceAdapter.path).toBe("orders.csv");
	await call("PUT", `/extract-store/extract/${first}`, { extractName: "updated orders", extractConfig: { sourceAdapter: { type: "csv", path: "new.csv" } } });
	await call("PUT", `/extract-store/extract/${first}/display-options`, { columns: ["id"] });
	const found = await call("GET", `/extract-store/extract/${first}`);
	expect(found).toMatchObject({ extractName: "updated orders", sourceId, datasetId: "dataset-a", version: 3, displayOptions: { columns: ["id"] } });
	expect((await call("GET", "/extract-store/extracts")).some((item: any) => item.rid === first)).toBe(true);
	expect(await call("POST", "/extract-store/extracts/source", [sourceId])).toEqual({ [sourceId]: [first, second] });
	expect((await call("GET", "/extract-store/extracts/source"))[sourceId]).toEqual([first, second]);
	expect(await call("POST", "/extract-store/extracts/count", [sourceId, "missing"])).toEqual({ [sourceId]: 2, missing: 0 });
	const page = await call("POST", "/extract-store/extracts/page", { sourceId, pageSize: 1 });
	expect(page.values.map((item: any) => item.rid)).toEqual([first]);
	const next = await call("POST", "/extract-store/extracts/page", { sourceId, pageSize: 1, pageToken: page.nextPageToken });
	expect(next.values.map((item: any) => item.rid)).toEqual([second]);
	expect(next.nextPageToken).toBeNull();
	const metadata = await call("POST", "/extract-store/extracts/metadata", [first, "missing"]);
	expect(Object.keys(metadata)).toEqual([first]);
	expect(metadata[first].created.time).toBe(found.createdAt);
	const { storedExtractHistories: versions } = await call("POST", "/extract-store/extract/history", { extractId: first });
	expect(Object.values(versions).map((item: any) => item.storedExtract.extractName)).toEqual(["orders", "updated orders", "updated orders"]);
	expect(versions["1"].extractVersionNumber).toBe(1);
	expect(versions["1"].versionMetadata.time).toBe(found.createdAt);
	expect(typeof versions["1"].versionMetadata.userId).toBe("string");
	expect(versions["3"].storedExtract.displayOptions).toEqual({ columns: ["id"] });
	expect(versions["1"].storedExtract.displayOptions).toBeUndefined();
	expect(await call("GET", `/extract-store/extract/${second}`)).toMatchObject({ extractName: "lines", version: 1 });
	await call("PUT", `/extract-store/extract/${first}`, { ...versions["1"].storedExtract, sparkProfiles: ["small"] });
	expect(await call("GET", `/extract-store/extract/${first}`)).toMatchObject({ extractName: "orders", version: 4, sparkProfiles: ["small"] });
	expect(versions["3"].storedExtract.extractName).toBe("updated orders");
	const older = await call("POST", "/extract-store/extract/history", { extractId: first, fromExtractVersionNumber: 2 });
	expect(Object.keys(older.storedExtractHistories)).toEqual(["1", "2"]);
	await call("DELETE", `/extract-store/extract/history/${first}/1`);
	expect(Object.keys((await call("POST", "/extract-store/extract/history", { extractId: first })).storedExtractHistories)).toEqual(["2", "3", "4"]);
	expect(await call("GET", `/extract-store/extract/${first}`)).toMatchObject({ version: 4, extractName: "orders", sparkProfiles: ["small"] });
	await call("DELETE", `/extract-store/extract/history/${first}/1`, undefined, 404);
	await call("POST", "/extract-store/extract/history", { extractId: first, fromExtractVersionNumber: 0 }, 400);
	expect(Object.keys((await call("POST", "/extract-store/extract/history", { extractId: first, fromExtractVersionNumber: 2 })).storedExtractHistories)).toEqual(["2"]);
	expect((await kvGet<any[]>("magritte-coordinator", "extracts"))?.find((item) => item.rid === first)?.name).toBe("orders");
	for (const id of [first, second, other]) await call("DELETE", `/extract-store/extract/${id}`);
	expect(await call("POST", "/extract-store/extracts/count", [sourceId])).toEqual({ [sourceId]: 0 });
	expect((await kvGet<any[]>("magritte-coordinator", "extracts"))?.some((item) => item.rid === first)).toBe(false);
	expect((await call("GET", "/extract-store/extracts/source"))[sourceId]).toBeUndefined();
	expect((await call("GET", `/extract-store/extract/${first}`, undefined, 404)).errorCode).toBe("NOT_FOUND");
	const retained = await call("POST", "/extract-store/extract/history", { extractId: first });
	expect(Object.keys(retained.storedExtractHistories)).toEqual(["2", "3", "4"]);
	expect(retained.storedExtractHistories["4"].storedExtract.extractName).toBe("orders");
	expect(retained.storedExtractHistories["3"].storedExtract.displayOptions).toEqual({ columns: ["id"] });
	expect(Object.keys((await call("POST", "/extract-store/extract/history", { extractId: second })).storedExtractHistories)).toEqual(["1"]);
});
