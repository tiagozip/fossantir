import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { userContext } from "../lib/current-user";
import { createConnector, getConnector, sync as syncConnector } from "../lib/connectors";
import emailService from "../services/email-service";
import foundrySync from "../services/sync-service";
import hyperauto from "../services/hyperauto";
import iceberg from "../services/iceberg";
import inboundMessageListener from "../services/inbound-message-listener";
import magritteCoordinator from "../services/magritte-coordinator";
import webhooks from "../services/webhooks";
import type { Ctx, Service } from "../router";

const admin = {
	id: "00000000-0000-4000-8000-000000000001",
	username: "admin",
	displayName: "Admin",
	email: "admin@example.com",
	isAdmin: true,
};

const call = async (
	service: Service,
	path: string,
	method: string,
	body?: unknown,
) => {
	const url = new URL(`http://localhost${path}`);
	const ctx: Ctx = {
		path,
		url,
		method,
		req: new Request(url, {
			method,
			headers: body === undefined ? undefined : { "content-type": "application/json" },
			body: body === undefined ? undefined : JSON.stringify(body),
		}),
		body: async () => body ?? {},
	};
	const response = await userContext.run(admin, () => service.handle(ctx));
	expect(response).toBeInstanceOf(Response);
	if (!response) throw new Error(`${service.name} did not answer ${method} ${path}`);
	return response;
};

test("magritte data-connection splash routes answer healthy placeholders", async () => {
	const extracts = await call(
		magritteCoordinator,
		"/magritte-coordinator/api/extract-store/extracts/source",
		"GET",
	);
	expect(extracts.status).toBe(200);
	expect(await extracts.json()).toEqual({});

	const sourceTypes = await call(
		magritteCoordinator,
		"/magritte-coordinator/api/source-store/sources/types",
		"GET",
	);
	expect(sourceTypes.status).toBe(200);
	expect(await sourceTypes.json()).toMatchObject({
		directory: {
			name: expect.any(String),
			capabilities: expect.any(Array),
		},
	});

	const preload = await call(
		magritteCoordinator,
		"/magritte-coordinator/api/external-stack/front-end-preload-info",
		"GET",
	);
	expect(preload.status).toBe(200);
	expect(await preload.json()).toEqual({ externalStacks: expect.any(Array), stacks: expect.any(Array), canCreateExternalStacks: true, enabledAsSource: true, enabledAsDestination: true });
});

test("postgres and s3 connectors sync without inline fallbacks", async () => {
	const postgresRows = [
		{ id: 1, name: "Ada" },
		{ id: 2, name: "Grace" },
	];
	const postgres = createConnector({
		name: "pg live",
		kind: "postgres",
		config: {
			connectionString: "env:FOSSANTIR_TEST_CONNECTOR_DSN",
			query: "select 1",
		},
	});
	if (!postgres) throw new Error("postgres connector missing");
	process.env.FOSSANTIR_TEST_CONNECTOR_DSN = "postgres://test";
	const originalFetch = globalThis.fetch;
	const originalEnv = Bun.env.FOSSANTIR_TEST_CONNECTOR_DSN;
	const allowPrivate = process.env.FOSSANTIR_CONNECTOR_ALLOW_PRIVATE;
	process.env.FOSSANTIR_CONNECTOR_ALLOW_PRIVATE = "1";
	try {
		const originalKind = await import("../lib/connectors");
		const kind = originalKind.getKind("postgres");
		if (!kind) throw new Error("postgres kind missing");
		kind.pull = async () => postgresRows;
		const result = await syncConnector(postgres);
		expect(result.rowCount).toBe(2);
		expect(getConnector(postgres.id)?.datasetRid).toBeTruthy();

		const dir = mkdtempSync(join(tmpdir(), "fossantir-s3-"));
		const csvPath = join(dir, "data.csv");
		writeFileSync(csvPath, "id,name\n1,oak\n2,pine\n");
		globalThis.fetch = async (input) => {
			const url = String(input);
			if (!url.includes("/bucket/data.csv")) throw new Error(`unexpected fetch ${url}`);
			return new Response(Bun.file(csvPath));
		};
		const s3 = createConnector({
			name: "s3 live",
			kind: "s3",
			config: {
				bucket: "bucket",
				key: "data.csv",
				endpoint: "http://203.0.113.10",
			},
		});
		if (!s3) throw new Error("s3 connector missing");
		const s3Result = await syncConnector(s3);
		expect(s3Result.rowCount).toBe(2);
		rmSync(dir, { recursive: true, force: true });
	} finally {
		globalThis.fetch = originalFetch;
		if (originalEnv === undefined) delete Bun.env.FOSSANTIR_TEST_CONNECTOR_DSN;
		else Bun.env.FOSSANTIR_TEST_CONNECTOR_DSN = originalEnv;
		if (allowPrivate === undefined) delete process.env.FOSSANTIR_CONNECTOR_ALLOW_PRIVATE;
		else process.env.FOSSANTIR_CONNECTOR_ALLOW_PRIVATE = allowPrivate;
	}
});

test("foundry sync runner records a job for the shipped demo sync", async () => {
	const listed = await call(
		foundrySync,
		"/foundry-sync/api/sync2/datasets/syncs",
		"POST",
		["ri.foundry.main.dataset.airports"],
	);
	const syncs = await listed.json();
	const sync = syncs.find(
		(item: { syncKey: { targetName: string } }) =>
			item.syncKey.targetName === "demo-target",
	);
	expect(sync).toBeDefined();

	const sourceRid = `ri.foundry.main.dataset.sync-source-${crypto.randomUUID()}`;
	const outputRid = `ri.foundry.main.dataset.sync-output-${crypto.randomUUID()}`;
	const timestamp = new Date().toISOString();
	const { branches, files, resources, transactions } = await import("../lib/store");
	resources.push(
		{
			rid: sourceRid,
			name: "sync source",
			type: "dataset",
			parent: "ri.compass.main.folder.datasets",
			createdBy: admin.id,
			createdAt: timestamp,
			updatedAt: timestamp,
		},
		{
			rid: outputRid,
			name: "sync output",
			type: "dataset",
			parent: "ri.compass.main.folder.datasets",
			createdBy: admin.id,
			createdAt: timestamp,
			updatedAt: timestamp,
		},
	);
	branches.push(
		{
			id: "master",
			rid: `ri.foundry.main.branch.source-${crypto.randomUUID()}`,
			datasetRid: sourceRid,
			parentBranchId: null,
			createdAt: timestamp,
		},
		{
			id: "master",
			rid: `ri.foundry.main.branch.output-${crypto.randomUUID()}`,
			datasetRid: outputRid,
			parentBranchId: null,
			createdAt: timestamp,
		},
	);
	const transactionRid = `ri.foundry.main.transaction.${crypto.randomUUID()}`;
	transactions.push({
		rid: transactionRid,
		datasetRid: sourceRid,
		branchId: "master",
		status: "COMMITTED",
		type: "SNAPSHOT",
		startedAt: timestamp,
		closedAt: timestamp,
	});
	files.push({
		datasetRid: sourceRid,
		transactionRid,
		path: "data.csv",
		sizeBytes: 12,
		content: "id,name\n1,a\n",
	});
	const configured = await call(
		foundrySync,
		`/foundry-sync/api/sync2/dataset/${encodeURIComponent(sourceRid)}/branch/master/target/demo-target/sync`,
		"PUT",
		{ syncSpec: { syncType: "REST" }, outputRid },
	);
	expect(configured.status).toBe(200);
	const run = await call(
		foundrySync,
		`/foundry-sync/api/runner/dataset/${encodeURIComponent(sourceRid)}/branch/master/target/demo-target/run`,
		"POST",
	);
	expect(run.status).toBe(200);
	const job = await run.json();
	expect(job.status).toBe("SUCCESS");
	expect(job.jobRid).toEqual(expect.stringContaining("ri.foundry-sync.main.job."));
});

test("hyperauto, iceberg and inbound-message-listener list endpoints answer empty healthy pages", async () => {
	const hyperautoList = await call(hyperauto, "/hyperauto/api/integrations", "GET");
	expect(await hyperautoList.json()).toEqual({
		values: [],
		integrations: [],
		nextPageToken: null,
	});

	const icebergList = await call(iceberg, "/iceberg/api/tables", "GET");
	expect(await icebergList.json()).toEqual({ values: [], nextPageToken: null });

	const inboundList = await call(
		inboundMessageListener,
		"/inbound-message-listener/api/targets",
		"GET",
	);
	expect(await inboundList.json()).toEqual({ values: [], nextPageToken: null });
});

test("webhooks and email-service remain management-only contracts", async () => {
	const created = await call(webhooks, "/webhooks/api/webhooks", "POST", {
		name: "alerts",
		url: "https://example.com/hook",
	});
	expect(created.status).toBe(200);
	const webhook = await created.json();
	expect(webhook.url).toBe("https://example.com/hook");

	const sentinelList = await call(emailService, "/email-service/api/sentinel/org1", "GET");
	expect(await sentinelList.json()).toEqual([]);

	const sentinelCreate = await call(
		emailService,
		"/email-service/api/sentinel/org1",
		"POST",
		"*.example.com",
	);
	expect(sentinelCreate.status).toBe(200);
	const rule = await sentinelCreate.json();
	expect(rule).toMatchObject({ id: expect.any(String), value: "*.example.com" });

	const suppression = await call(
		emailService,
		"/email-service/api/suppression/org1",
		"GET",
	);
	expect(suppression.status).toBe(200);
	expect(await suppression.json()).toEqual({ response: [], nextPageToken: null });
});
