import { describe, expect, test } from "bun:test";
import type { Ctx } from "../router";
import rowLevelPolicyServiceApi from "../services/row-level-policy-service-api";
import { isDataset, me, txnsOf } from "../lib/store";

const datasetRid = "ri.foundry.main.dataset.airports";
const prefix = "/row-level-policy-service/api";

const call = async (method: string, suffix: string, payload?: unknown) => {
	const path = `${prefix}${suffix}`;
	const url = new URL(`http://localhost${path}`);
	const ctx: Ctx = {
		path,
		url,
		method,
		req: new Request(url, { method }),
		body: async () => (payload ?? {}) as Record<string, unknown>,
	};
	const res = await rowLevelPolicyServiceApi.handle(ctx);
	expect(res).toBeDefined();
	return res as Response;
};

describe("row-level-policy-service batch methods", () => {
	test("the airports dataset is seeded for these assertions", () => {
		expect(isDataset(datasetRid)).toBe(true);
		expect(txnsOf(datasetRid).length).toBeGreaterThan(0);
	});

	test("batchPutDatasetPolicyInfo then batchGetDatasetPolicyInfo round-trips", async () => {
		const put = await call("PUT", "/batch/datasets", {
			[datasetRid]: { policyColumn: "region" },
		});
		expect(put.status).toBe(200);
		expect(await put.json()).toEqual({ updated: [datasetRid] });

		const get = await call("POST", "/batch/datasets", [datasetRid, "ri.unknown"]);
		expect(get.status).toBe(200);
		const body = await get.json();
		expect(Object.keys(body)).toEqual([datasetRid]);
		expect(body[datasetRid].policyColumn).toBe("region");
		expect(body[datasetRid].datasetPolicyStatus).toBe(
			"ROW_OR_COLUMN_POLICY_ENABLED",
		);
	});

	test("batchRemoveDatasetPolicies clears configuration", async () => {
		await call("PUT", "/batch/datasets", {
			[datasetRid]: { policyColumn: "region" },
		});
		const remove = await call("POST", "/batch/datasets/remove", [datasetRid]);
		expect(remove.status).toBe(200);
		expect(await remove.json()).toEqual({ removed: [datasetRid] });

		const get = await call("POST", "/batch/datasets", [datasetRid]);
		const body = await get.json();
		expect(body[datasetRid].datasetPolicyStatus).toBe(
			"NO_ROW_OR_COLUMN_POLICY",
		);
	});

	test("batchCreateOrUpdate/batchGetDatasetAclGroups and group enable round-trip", async () => {
		const put = await call("PUT", "/batch/datasets/groups/v1", {
			g1: { name: "g1", members: [] },
		});
		expect(put.status).toBe(200);
		expect(await put.json()).toEqual({ updated: ["g1"] });

		const get = await call("POST", "/batch/datasets/groups/v1", ["g1", "g2"]);
		const groups = await get.json();
		expect(Object.keys(groups)).toEqual(["g1"]);
		expect(groups.g1.name).toBe("g1");

		const enable = await call("PUT", "/batch/datasets/groups", { g1: true });
		expect(enable.status).toBe(200);
		expect(await enable.json()).toEqual({ updated: ["g1"] });
	});

	test("policy batch create, read, rid, exists and delete round-trip", async () => {
		const upsert = await call("POST", "/batch/policies/create-or-update", {
			p1: { description: "one" },
			p2: { description: "two" },
		});
		const created = await upsert.json();
		expect(created.p1.name).toBe("p1");
		expect(created.p1.rid).toMatch(
			/^ri\.row-level-policy-service\.main\.policy\./,
		);

		const read = await call("POST", "/batch/policies", ["p1", "p2", "nope"]);
		const policies = await read.json();
		expect(Object.keys(policies).sort()).toEqual(["p1", "p2"]);

		const rids = await call("POST", "/batch/policies/rid", ["p1", "p3"]);
		const ridMap = await rids.json();
		expect(ridMap.p1).toBe(created.p1.rid);
		expect(typeof ridMap.p3).toBe("string");

		const exists = await call("POST", "/batch/policies/exists", ["p1", "nope"]);
		const existsMap = await exists.json();
		expect(existsMap.p1).toBe(created.p1.rid);
		expect(existsMap.nope).toBeNull();

		const del = await call("DELETE", "/batch/policies/delete", ["p1", "nope"]);
		expect(await del.json()).toEqual({ deleted: ["p1"] });

		const after = await call("POST", "/batch/policies", ["p1", "p2"]);
		expect(Object.keys(await after.json())).toEqual(["p2"]);
	});

	test("view metadata batches key datasets and users to FULL views", async () => {
		const txn = txnsOf(datasetRid)[0].rid;
		const datasets = await call("POST", "/batch/datasets/info", [
			{ datasetRid, endTransactionRid: txn },
			{ datasetRid: "ri.unknown", endTransactionRid: txn },
		]);
		const datasetsBody = await datasets.json();
		expect(Object.keys(datasetsBody)).toEqual([datasetRid]);
		expect(datasetsBody[datasetRid].viewType).toBe("FULL");

		const users = await call("POST", "/batch/users/datasets/info", [
			{ userId: me.id, datasetRid, endTransactionRid: txn },
		]);
		const usersBody = await users.json();
		expect(usersBody[me.id][datasetRid].viewType).toBe("FULL");

		const views = await call("POST", "/batch/views/datasets", [{ datasetRid }]);
		const viewsBody = await views.json();
		expect(viewsBody[datasetRid].viewType).toBe("FULL");

		const allowed = await call("POST", "/batch/views/users/allowed-policies", [
			{ userId: me.id },
		]);
		expect((await allowed.json())[me.id]).toEqual({
			allowedPolicies: [],
			values: [],
		});
	});

	test("areUsersCellLevelPolicyExempt maps known principals to false", async () => {
		const res = await call("POST", "/batch/users/exempt", [me.id, "nobody"]);
		expect(await res.json()).toEqual({ [me.id]: false });
	});
});

describe("row-level-policy-service ontology direct sources", () => {
	test("getDatasetPolicyInfo answers for a direct source rid", async () => {
		const res = await call(
			"GET",
			"/datasets/ri.ontology.main.direct-source.flights",
		);
		expect(res.status).toBe(200);
		expect((await res.json()).datasetPolicyStatus).toBe(
			"NO_ROW_OR_COLUMN_POLICY",
		);
	});

	test("an unknown dataset rid is still not found", async () => {
		const res = await call("GET", "/datasets/ri.unknown");
		expect(res.status).toBe(404);
	});
});
