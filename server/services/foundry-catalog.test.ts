import { expect, test } from "bun:test";
import { branches, files, resources, transactions } from "../lib/store";
import catalog from "./foundry-catalog";

const call = async (path: string, method = "GET", input: unknown = {}) => {
	const url = new URL(`http://localhost/foundry-catalog/api${path}`);
	const response = await catalog.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => input,
	});
	expect(response).toBeInstanceOf(Response);
	if (!response) throw new Error(`catalog did not handle ${method} ${path}`);
	return response;
};

const json = async (path: string, method = "GET", input: unknown = {}) => {
	const response = await call(path, method, input);
	return { response, data: await response.json() };
};

test("non-get catalog endpoints create datasets, branches, transactions, and files", async () => {
	const suffix = crypto.randomUUID();
	const datasetRid = `ri.foundry.main.dataset.test-${suffix}`;
	try {
		const created = await json("/catalog/datasets", "POST", {
			datasetRid,
			name: "Catalog write test",
		});
		expect(created.data).toMatchObject({ rid: datasetRid });
		expect(
			resources.find((resource) => resource.rid === datasetRid)?.type,
		).toBe("dataset");
		expect(
			branches.some(
				(branch) => branch.datasetRid === datasetRid && branch.id === "master",
			),
		).toBe(true);

		const branch = await json(
			`/catalog/datasets/${datasetRid}/branchesUnrestricted2/dev`,
			"POST",
			{ parentBranchId: "master" },
		);
		expect(branch.data).toMatchObject({ datasetRid, branchId: "dev" });

		const transaction = await json(
			`/catalog/datasets/${datasetRid}/transactions`,
			"POST",
			{ branchId: "dev", transactionType: "SNAPSHOT" },
		);
		expect(transaction.data.status).toBe("OPEN");
		expect(transaction.data.branchId).toBe("dev");

		const logicalPath = encodeURIComponent("folder/data.csv");
		const opened = await json(
			`/catalog/datasets/${datasetRid}/transactions/${transaction.data.rid}/files/open/${logicalPath}`,
			"POST",
		);
		expect(opened.data.logicalPath).toBe("folder/data.csv");

		const closed = await json(
			`/catalog/datasets/${datasetRid}/transactions/${transaction.data.rid}/files/close/${logicalPath}`,
			"POST",
			{ content: "id,name\n1,Ada\n" },
		);
		expect(closed.data).toMatchObject({
			logicalPath: "folder/data.csv",
			transactionRid: transaction.data.rid,
		});
		expect(
			files.some(
				(file) =>
					file.datasetRid === datasetRid && file.path === "folder/data.csv",
			),
		).toBe(true);

		const committed = await json(
			`/catalog/datasets/${datasetRid}/transactions/${transaction.data.rid}/commit`,
			"POST",
			{ record: {} },
		);
		expect(committed.data.status).toBe("COMMITTED");
		expect(committed.data.closeTime).toEqual(expect.any(String));

		const latest = await json("/catalog/batch/latest-transactions2", "POST", [
			{ datasetRid, branchId: "dev" },
		]);
		expect(latest.data.entries[0]).toMatchObject({
			key: { datasetRid, branchId: "dev" },
			value: { rid: transaction.data.rid },
		});
		expect(latest.data.entries[0].value.transaction.rid).toBe(
			transaction.data.rid,
		);
		expect(
			latest.data.entries[0].value.securedTransaction.transaction.rid,
		).toBe(transaction.data.rid);
	} finally {
		for (const list of [files, transactions, branches, resources]) {
			for (let index = list.length - 1; index >= 0; index--) {
				const item = list[index] as { rid?: string; datasetRid?: string };
				if (item.rid === datasetRid || item.datasetRid === datasetRid)
					list.splice(index, 1);
			}
		}
	}
});

test("unknown dataset catalog routes return a conjure 404", async () => {
	const response = await call(
		"/catalog/datasets/ri.foundry.main.dataset.missing-catalog-test",
	);
	expect(response.status).toBe(404);
	const data = await response.json();
	expect(data).toMatchObject({
		errorCode: "NOT_FOUND",
		errorName: "Catalog:DatasetsNotFound",
		parameters: { datasetRid: "ri.foundry.main.dataset.missing-catalog-test" },
	});
	expect(data.errorInstanceId).toEqual(expect.any(String));
});

test("latest-transactions2 skips branches without committed transactions", async () => {
	const existing = {
		datasetRid: "ri.foundry.main.dataset.flights",
		branchId: "master",
	};
	const missing = {
		datasetRid: "ri.foundry.main.dataset.flights",
		branchId: `missing-${crypto.randomUUID()}`,
	};
	const { data } = await json("/catalog/batch/latest-transactions2", "POST", [
		existing,
		missing,
		{ datasetAndBranchId: missing },
	]);
	expect(data.entries.map((entry: { key: unknown }) => entry.key)).toEqual([
		existing,
	]);
	expect(data.entries[0].value.rid).toEqual(expect.any(String));
});
