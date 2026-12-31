import { beforeAll, expect, test } from "bun:test";
import { kvSet, migrate, pg } from "../db";
import { dispatch, loadServices } from "../router";
import { usageAccountRid } from "../services/usage-aggregator";
import { containers, deployments } from "../services/code-workspaces";
import { files, objectTypeDefs, transactions } from "../lib/store";

beforeAll(async () => { await loadServices(); });

const post = async (relative: string, payload: unknown) => {
	const path = `/usage-aggregator/api${relative}`;
	const url = new URL(path, "http://localhost");
	const response = await dispatch(new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) }), url, path);
	expect(response?.status).toBe(200);
	return response?.json();
};

const get = async () => {
	const path = "/usage-aggregator/api/usage/projects/feature-flags";
	const url = new URL(path, "http://localhost");
	const response = await dispatch(new Request(url), url, path);
	expect(response?.status).toBe(200);
	return response?.json();
};

test("project feature flags read persisted configuration", async () => {
	await migrate();
	await pg`delete from kv where namespace = 'usage' and key = 'project-feature-flags'`;
	expect((await get()).IS_INTERNAL_TABLES_ENABLED).toBe(false);
	await kvSet("usage", "project-feature-flags", {
		IS_INTERNAL_TABLES_ENABLED: true,
	});
	expect((await get()).IS_INTERNAL_TABLES_ENABLED).toBe(true);
});

test("project storage buckets include committed files and apply project and time scopes", async () => {
	const project = "ri.compass.main.folder.proj-demo";
	const dataset = "ri.foundry.main.dataset.flights";
	const transaction = transactions.find(
		(txn) => txn.datasetRid === dataset && txn.status === "COMMITTED",
	);
	if (!transaction) throw new Error("missing flights transaction");
	const object = {
		id: "usage-object",
		rid: "ri.ontology.main.object-type.usage-object",
		datasetRid: dataset,
		primaryKey: "flight_id",
		titleProperty: null,
		displayName: "Usage object",
		pluralDisplayName: "Usage objects",
		properties: [],
	};
	objectTypeDefs.push(object);
	const file = {
		path: "usage-test.txt",
		datasetRid: dataset,
		transactionRid: transaction.rid,
		sizeBytes: 17,
		content: "small",
	};
	files.push(file);
	try {
		for (const path of [
			"/usage/projects/all-projects/disk",
			"/usage/projects/all-visible-projects/disk",
			"/usage/projects/usage-account-projects/disk",
			"/usage/projects/all-projects/indexed-storage",
			"/usage/projects/all-visible-projects/indexed-storage",
			"/usage/projects/usage-account-projects/indexed-storage",
		]) {
			const input = {
				projectRids: [project],
				usageAccountRid,
				period: "DAILY",
			};
			files.splice(files.indexOf(file), 1);
			const baseline = await post(path, input);
			files.push(file);
			const included = await post(path, input);
			const usage = included.usageByProject[project];
			expect(usage.total - baseline.usageByProject[project].total).toBe(17);
			if (path.includes("usage-account-projects")) {
				expect((await post(path, { ...input, usageAccountRid: "other" })).usageByProject).toEqual({});
			}
			expect(
				Object.values(usage.data).reduce<number>(
					(sum, bytes) => sum + Number(bytes),
					0,
				),
			).toBe(usage.total);
			const excluded = await post(path, {
				...input,
				startInclusive: "2099-01-01T00:00:00Z",
			});
			expect(excluded.usageByProject[project]).toEqual({ data: {}, total: 0 });
		}
	} finally {
		files.splice(files.indexOf(file), 1);
		objectTypeDefs.splice(objectTypeDefs.indexOf(object), 1);
	}
});

test("project usage rejects invalid time ranges instead of returning misleading totals", async () => {
	for (const path of ["/usage/projects/all-projects/disk", "/usage/projects/all-projects/interactive-compute"]) {
		const url = new URL(`/usage-aggregator/api${path}`, "http://localhost");
		const response = await dispatch(new Request(url, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ startInclusive: "2099-01-01T00:00:00Z", endInclusive: "2025-01-01T00:00:00Z" }),
		}), url, url.pathname);
		if (!response) throw new Error(`Unhandled ${path}`);
		expect(response.status).toBe(400);
		expect((await response.json()).errorName).toBe("Default:InvalidArgument");
	}
});

test("workspace usage splits sessions at midnight and weights reservations by project CPU", async () => {
	const project = "ri.compass.main.folder.proj-demo";
	const createdAt = "2025-01-01T23:59:50.000Z";
	const container = {
		rid: "test-container",
		projectRid: project,
		name: "meter",
		kind: "test",
		repositoryRid: null,
		license: null,
		createdBy: "test",
		createdAt,
		updatedAt: createdAt,
		spec: {},
	};
	const deployment = {
		deploymentRid: "meter-session",
		containerRid: container.rid,
		branch: "master",
		versionId: null,
		externalId: null,
		status: "PAUSED",
		sessionToken: "",
		url: "",
		createdBy: "test",
		createdAt,
		pausedAt: "2025-01-02T00:00:20.000Z",
	};
	containers.push(container);
	deployments.push(deployment);
	await kvSet("code-workspaces", `profile:${project}`, { cpu: 4 });
	try {
		for (const path of [
			"/usage/projects/all-projects",
			"/usage/projects/all-visible-projects",
			"/usage/projects/usage-account-projects",
			"/usage/projects/all-projects/interactive-compute",
			"/usage/projects/all-visible-projects/interactive-compute",
			"/usage/projects/usage-account-projects/interactive-compute",
		]) {
			const scale = path.endsWith("/interactive-compute") ? 1 : 4;
			const input = {
				projectRids: [project],
				usageAccountRid,
				startInclusive: "2025-01-01T23:59:55.000Z",
				endInclusive: "2025-01-02T00:01:00Z",
			};
			const usage = await post(path, input);
			expect(usage.usageByProject[project]).toEqual({
				data: {
					"2025-01-01T00:00:00.000Z": 5 * scale,
					"2025-01-02T00:00:00.000Z": 20 * scale,
				},
				total: 25 * scale,
			});
			const clipped = await post(path, {
				...input,
				startInclusive: "2025-01-02T00:00:05.000Z",
				endInclusive: "2025-01-02T00:00:14.999Z",
			});
			expect(clipped.usageByProject[project]).toEqual({
				data: { "2025-01-02T00:00:00.000Z": 10 * scale },
				total: 10 * scale,
			});
			if (path.includes("usage-account-projects"))
				expect(
					(await post(path, { ...input, usageAccountRid: "other" }))
						.usageByProject,
				).toEqual({});
		}
	} finally {
		containers.splice(containers.indexOf(container), 1);
		deployments.splice(deployments.indexOf(deployment), 1);
		await pg`delete from kv where namespace = 'code-workspaces' and key = ${`profile:${project}`}`;
	}
});
