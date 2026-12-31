import { describe, expect, test } from "bun:test";
import { migrate } from "../db";
import { branches } from "../lib/store";
import type { Ctx } from "../router";
import graphqlGateway from "../services/graphql-gateway";
import restrictedView from "../services/restricted-view";

await migrate();

const datasetRid = "ri.foundry.main.dataset.flights";

const callRestrictedView = async (
	method: string,
	suffix: string,
	payload?: unknown,
) => {
	const url = new URL(`http://localhost/restricted-view${suffix}`);
	const ctx: Ctx = {
		path: url.pathname,
		url,
		method,
		req: new Request(url, { method }),
		body: async () => (payload ?? {}) as Record<string, unknown>,
	};
	const res = await restrictedView.handle(ctx);
	expect(res).toBeDefined();
	return res as Response;
};

const graphql = async (query: string, variables: Record<string, unknown> = {}) => {
	const path = "/graphql-gateway/api/graphql";
	const url = new URL(`http://localhost${path}`);
	const res = await graphqlGateway.handle({
		path,
		url,
		method: "POST",
		req: new Request(url, { method: "POST" }),
		body: async () => ({ query, variables }),
	});
	const text = await (res as Response).text();
	const payload = text.startsWith("data:") ? text.slice(5) : text;
	return JSON.parse(payload).data;
};

describe("granular permissions app", () => {
	test("the compose page permission gate reports canCreateRestrictedView", async () => {
		const data = await graphql(
			`query DatasetPermissions($rid: String!) {
				catalogDataset(rid: $rid) {
					rid
					permissionsV2 { canCreateRestrictedView }
				}
			}`,
			{ rid: datasetRid },
		);
		expect(data.catalogDataset.rid).toBe(datasetRid);
		expect(data.catalogDataset.permissionsV2.canCreateRestrictedView).toBe(true);
	});

	test("createRestrictedView then read back its metadata and schema", async () => {
		const created = await callRestrictedView("POST", "/create", {
			datasetRid,
			name: "flights restricted",
			folderRid: "ri.compass.main.folder.demo",
			branchId: "master",
			markings: ["marking-a"],
		});
		expect(created.status).toBe(200);
		const { restrictedViewRid } = await created.json();
		expect(typeof restrictedViewRid).toBe("string");

		const metadata = await callRestrictedView(
			"GET",
			`/views/${restrictedViewRid}/metadata`,
		);
		expect(await metadata.json()).toMatchObject({
			rid: restrictedViewRid,
			datasetRid,
			name: "flights restricted",
			folderRid: "ri.compass.main.folder.demo",
			branchId: "master",
			markings: ["marking-a"],
			isSevered: false,
		});

		const schema = await callRestrictedView(
			"GET",
			`/views/${restrictedViewRid}/schema`,
		);
		const { fields } = await schema.json();
		expect(fields.map((field: { name: string }) => field.name)).toContain(
			"flight_id",
		);
	});

	test("createRestrictedView rejects an unknown dataset", async () => {
		const created = await callRestrictedView("POST", "/create", {
			datasetRid: "ri.foundry.main.dataset.does-not-exist",
		});
		expect(created.status).toBe(404);
	});

	test("transactions show up in the restricted view history", async () => {
		const created = await callRestrictedView("POST", "/create", {
			datasetRid,
			name: "history view",
		});
		const { restrictedViewRid } = await created.json();

		const rids: string[] = [];
		for (let i = 0; i < 3; i++) {
			const txn = await callRestrictedView(
				"POST",
				`/views/${restrictedViewRid}/transactions`,
			);
			rids.push((await txn.json()).restrictedViewTransactionRid);
		}

		const first = await callRestrictedView(
			"GET",
			`/views/${restrictedViewRid}/history?pageSize=2`,
		);
		const page = await first.json();
		expect(page.restrictedViewTransactionMetadatas).toHaveLength(2);
		expect(page.nextPageToken).toBe("2");
		expect(page.restrictedViewTransactionMetadatas[0].rid).toBe(rids[2]);

		const second = await callRestrictedView(
			"GET",
			`/views/${restrictedViewRid}/history?pageSize=2&pageToken=${page.nextPageToken}`,
		);
		const rest = await second.json();
		expect(rest.restrictedViewTransactionMetadatas).toHaveLength(1);
		expect(rest.nextPageToken).toBeNull();
		expect(rest.restrictedViewTransactionMetadatas[0].rid).toBe(rids[0]);

		const txnMetadata = await callRestrictedView(
			"GET",
			`/views/${restrictedViewRid}/transactions/${rids[0]}/metadata`,
		);
		expect(await txnMetadata.json()).toMatchObject({
			rid: rids[0],
			status: "COMMITTED",
		});
	});

	test("history and metadata 404 for an unknown restricted view", async () => {
		const missing = "ri.gps.main.restricted-view.missing";
		expect(
			(await callRestrictedView("GET", `/views/${missing}/metadata`))
				.status,
		).toBe(404);
		expect(
			(await callRestrictedView("GET", `/views/${missing}/history`))
				.status,
		).toBe(404);
	});

	test("updateRestrictedView and rebase persist", async () => {
		const created = await callRestrictedView("POST", "/create", {
			datasetRid,
			name: "mutable view",
		});
		const { restrictedViewRid } = await created.json();

		expect(
			(
				await callRestrictedView(
					"PUT",
					`/views/${restrictedViewRid}`,
					{ isSevered: true, assumedMarkings: ["m1"] },
				)
			).status,
		).toBe(204);
		const branch = {
			id: `develop-${crypto.randomUUID()}`,
			rid: `ri.foundry-catalog.main.branch.${crypto.randomUUID()}`,
			datasetRid,
			parentBranchId: "master",
			createdAt: new Date().toISOString(),
		};
		branches.push(branch);
		try {
			const rebased = await callRestrictedView(
				"POST",
				`/views/${restrictedViewRid}/branch/rebase`,
				{ sourceBranch: branch.rid },
			);
			expect(rebased.status).toBe(204);
		} finally {
			branches.splice(branches.indexOf(branch), 1);
		}

		const metadata = await callRestrictedView(
			"GET",
			`/views/${restrictedViewRid}/metadata`,
		);
		expect(await metadata.json()).toMatchObject({
			isSevered: true,
			assumedMarkings: ["m1"],
			branchId: branch.id,
		});
	});
});
