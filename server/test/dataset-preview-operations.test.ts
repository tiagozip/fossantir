import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { fallbackUser, userContext } from "../lib/current-user";
import { registerExtraSeed } from "../lib/seed-extra";
import { dispatch, loadServices } from "../router";

registerExtraSeed();
beforeAll(loadServices);
const call = async (path: string) => {
	const url = new URL(path, "http://localhost");
	const response = await dispatch(new Request(url), url, url.pathname);
	if (!response) throw new Error(`unhandled ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};

const assertOrders = (value: { type: string; success: { rows: unknown[][]; foundryFields: { name: string }[] } }) => {
	expect(value.type).toBe("success");
	expect(value.success.rows.length).toBe(24);
	expect(value.success.foundryFields[0].name).toBe("order_id");
	expect(value.success.rows[0].slice(0, 5)).toEqual([1, 1, 3, 1, 129]);
};

test("sync, async and table preview operations execute dataset reads and persist poll jobs", async () => {
	const rid = "ri.foundry.main.dataset.orders";
	assertOrders(await call(`/contour/api/dataset-preview/${rid}/branches/master`));
	const limited = await call(`/contour/api/dataset-preview/${rid}/branches/master?bytesSizeLimit=100`);
	expect(limited.success.isTruncated).toBe(true);
	expect(limited.success.rows.length).toBeLessThan(24);
	const async = await call(`/contour/api/dataset-preview/${rid}/branches/master/async`);
	expect(async.type).toBe("inProgress");
	const independent = await call(`/contour/api/dataset-preview/${rid}/branches/master/async?bytesSizeLimit=100`);
	expect(independent.inProgress.jobId).not.toBe(async.inProgress.jobId);
	expect(await kvGet("dataset-preview-jobs", independent.inProgress.jobId)).toMatchObject({ bytesSizeLimit: "100" });
	expect((await call(`/contour/api/dataset-preview/poll/${independent.inProgress.jobId}`)).success).toEqual(limited.success);
	assertOrders(await call(`/contour/api/dataset-preview/poll/${independent.inProgress.jobId}?bytesSizeLimit=100000`));
	expect(await kvGet("dataset-preview-jobs", async.inProgress.jobId)).toMatchObject({ datasetRid: rid, branchId: "master", ownerId: fallbackUser.id });
	const capped = await call(`/contour/api/dataset-preview/poll/v2/${async.inProgress.previewId}?bytesSizeLimit=100`);
	expect(capped.success.isTruncated).toBe(true);
	expect(capped.success.rows.length).toBeGreaterThan(0);
	expect(capped.success.rows.length).toBeLessThan(24);
	assertOrders(await call(`/contour/api/dataset-preview/poll/${async.inProgress.jobId}`));
	assertOrders(await call(`/contour/api/dataset-preview/poll/v2/${async.inProgress.previewId}`));
	const table = await call("/contour/api/dataset-preview/v2/tables/ri.tables.main.table.orders/branches/master/async");
	expect(table.type).toBe("inProgress");
	assertOrders(await call(`/contour/api/dataset-preview/poll/v2/${table.inProgress.previewId}`));
	const transactionRid = "ri.foundry-catalog.main.transaction.orders-1";
	const snapshot = await call(`/contour/api/dataset-preview/${rid}/branches/master/async?endTransactionRid=${transactionRid}`);
	expect(await kvGet("dataset-preview-jobs", snapshot.inProgress.jobId)).toMatchObject({ endTransactionRid: transactionRid });
	expect(await call(`/contour/api/dataset-preview/poll/v2/${snapshot.inProgress.previewId}`)).toEqual(
		await call(`/contour/api/dataset-preview/${rid}/branches/master?endTransactionRid=${transactionRid}`),
	);
});

test("restricted view previews apply the existing policy engine", async () => {
	const rid = "ri.gps.main.restricted-view.flights";
	const first = await call(`/contour/api/dataset-preview/restrictedViews/${rid}/async`);
	expect(first.type).toBe("inProgress");
	const firstResult = await call(`/contour/api/dataset-preview/poll/${first.inProgress.jobId}`);
	expect(firstResult.success.foundryFields.length).toBeGreaterThan(0);
	expect(firstResult.success.rows.length).toBeGreaterThan(0);
	const second = await call(`/contour/api/dataset-preview/restrictedViews/v2/${rid}/async`);
	expect(second.type).toBe("inProgress");
	const secondResult = await call(`/contour/api/dataset-preview/poll/v2/${second.inProgress.previewId}`);
	expect(secondResult.success.rows).toEqual(firstResult.success.rows);
	const capped = await call(`/contour/api/dataset-preview/poll/${first.inProgress.jobId}?bytesSizeLimit=1`);
	expect(capped.success.rows).toEqual([]);
	expect(capped.success.isTruncated).toBe(true);
});

test("preview initiation rejects missing datasets, branches and restricted views", async () => {
	for (const path of [
		"/contour/api/dataset-preview/missing/branches/master",
		"/contour/api/dataset-preview/ri.foundry.main.dataset.orders/branches/missing/async",
		"/contour/api/dataset-preview/v2/tables/ri.tables.main.table.missing/branches/master/async",
		"/contour/api/dataset-preview/restrictedViews/missing/async",
		"/contour/api/dataset-preview/restrictedViews/v2/missing/async",
	]) {
		const url = new URL(path, "http://localhost");
		const response = await dispatch(new Request(url), url, url.pathname);
		expect(response?.status).toBe(404);
		expect(await response?.json()).toMatchObject({ errorCode: "NOT_FOUND" });
	}
});

test("preview polling rejects unknown jobs and jobs owned by another caller", async () => {
	const job = await call("/contour/api/dataset-preview/ri.foundry.main.dataset.orders/branches/master/async");
	const request = async (id: string) => {
		const url = new URL(`http://localhost/contour/api/dataset-preview/poll/${id}`);
		return dispatch(new Request(url), url, url.pathname);
	};
	expect((await request("missing"))?.status).toBe(404);
	const forbidden = await userContext.run({ ...fallbackUser, id: "other-preview-owner" }, () => request(job.inProgress.jobId));
	expect(forbidden?.status).toBe(404);
	assertOrders(await call(`/contour/api/dataset-preview/poll/${job.inProgress.jobId}`));
});
