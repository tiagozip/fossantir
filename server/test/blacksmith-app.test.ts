import { afterAll, beforeAll, expect, test } from "bun:test";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let cookie = "";

beforeAll(async () => {
	server = await startServer("fossantir_test_blacksmith_app", {
		FOSSANTIR_ADMIN_USERNAME: "root",
		FOSSANTIR_ADMIN_PASSWORD: "root password 1",
	});
	cookie = (await login(server.origin, "root", "root password 1")).cookie;
}, 180_000);

afterAll(async () => {
	await server.stop();
});

const call = async (path: string, method = "GET", value?: unknown) => {
	const response = await fetch(`${server.origin}${path}`, {
		method,
		redirect: "manual",
		headers: { cookie, "content-type": "application/json" },
		body: value === undefined ? undefined : JSON.stringify(value),
	});
	return response;
};

const dataset = "ri.foundry.main.dataset.flights";

const createSession = async () => {
	const document = `ri.blacksmith.main.document.${crypto.randomUUID()}`;
	const delta = await (
		await call(`/contour/api/refs?parentRid=${document}`, "POST", {
			id: dataset,
			branch: "master",
			refName: "Preparing flights",
		})
	).json();
	const filter = await (
		await call(
			`/contour/api/refs/${delta.id.rid}/${delta.version.version}/create-from-ref-head?parentRid=${document}`,
			"POST",
			{ parameters: {} },
		)
	).json();
	const saved = await call(
		`/blobster/api/salt/autosave?filename=${encodeURIComponent("Prep one")}&parent=ri.compass.main.folder.datasets&rid=${document}`,
		"POST",
		{},
	);
	expect(saved.status).toBe(200);
	expect(await saved.json()).toEqual({ rid: document });
	const session = {
		sessionRid: document,
		deltaRefRid: delta.id.rid,
		filterRefRid: filter.id.rid,
	};
	const updated = await call(`/blobster/api/salt/${document}`, "PUT", session);
	expect(updated.status).toBe(200);
	return { document, delta, filter, session };
};

test("blacksmith-app gets its own shell with the preparation entrypoint", async () => {
	const bare = await call("/workspace/blacksmith-app/");
	expect(bare.status).toBe(200);
	const shell = await call("/workspace/blacksmith-app/");
	expect(shell.status).toBe(200);
	const html = await shell.text();
	expect(html).toContain('<base href="/workspace/blacksmith-app/"');
	expect(html).toContain("417625e96d0a05d1778d1f6fbb10c7358a38d466ac0662b127ae3ace4c8daa2c.js");
	expect(html).not.toContain("Permission denied");
});

test("a saved preparation is a compass resource whose session blob round trips", async () => {
	const { document, session, delta } = await createSession();
	const token = await call(`/blobster/api/salt/${document}/token`);
	expect(token.status).toBe(200);
	expect(await token.json()).toEqual(session);
	const resource = await (
		await call(`/compass/api/resources/${document}`)
	).json();
	expect(resource.name).toBe("Prep one");
	expect(resource.type).toBe("blacksmith-document");
	expect(delta.graphId).toEqual({ id: delta.id.rid });
	const taken = await call(
		`/blobster/api/salt/autosave?filename=again&parent=ri.compass.main.folder.datasets&rid=${document}`,
		"POST",
		{},
	);
	expect(taken.status).toBe(400);
	const orphan = await call(
		"/blobster/api/salt/autosave?filename=x&parent=ri.compass.main.folder.missing&rid=ri.blacksmith.main.document.orphan",
		"POST",
		{},
	);
	expect(orphan.status).toBe(400);
	expect(
		(await call("/blobster/api/salt/ri.blacksmith.main.document.none/token")).status,
	).toBe(404);
	expect(
		(await call("/blobster/api/salt/ri.blacksmith.main.document.none", "PUT", {})).status,
	).toBe(404);
});

test("the filter ref starts from the delta ref head and board responses resolve through it", async () => {
	const { delta, filter } = await createSession();
	const filterNode = filter.head.id;
	const response = await (
		await call(
			`/contour/api/refs/${filter.id.rid}/nodes/${filterNode}/board-response-v2`,
			"POST",
			{ parameters: {} },
		)
	).json();
	expect(response.board.graphId).toEqual({ id: filter.id.rid });
	expect(response.board.state["@type"]).toBe("StartingBoardStateV4");
	expect(response.board.state.startingSetDescription).toEqual({
		type: "refIdentified",
		refRid: { rid: delta.id.rid },
		head: { id: delta.head.id },
		graphId: { id: delta.id.rid },
	});
	const limited = await (
		await call(
			`/contour/api/results/v2/v2/refs/${filter.id.rid}/nodes/${filterNode}/compute-from-board`,
			"POST",
			{
				descriptionToCompute: {
					type: "limit",
					limit: 1000,
					parent: {
						type: "refIdentified",
						refRid: { rid: delta.id.rid },
						head: { id: delta.head.id },
						graphId: { id: delta.id.rid },
					},
				},
				resultQueryLimit: 1000,
			},
		)
	).json();
	expect(limited.jobSucceeded.jobId).toBeString();
});

test("a missing node answers 404 and a delta edit is picked up by the filter ref", async () => {
	const { delta, filter } = await createSession();
	const missing = await call(
		`/contour/api/refs/${filter.id.rid}/nodes/nope/board-response-v2`,
		"POST",
		{},
	);
	expect(missing.status).toBe(404);
	const inserted = await (
		await call(
			`/contour/api/refs/${delta.id.rid}/${delta.version.version}/nodes?parentNodeId=${delta.head.id}`,
			"POST",
			{
				boardType: "remove-columns",
				boardState: { columns: ["flight_id"], selectDistinct: false },
			},
		)
	).json();
	expect(inserted.ref.head.id).not.toBe(delta.head.id);

	const normalized = await (
		await call(
			`/contour/api/refs/${delta.id.rid}/${delta.version.version}/nodes?parentNodeId=${inserted.ref.head.id}`,
			"POST",
			{
				boardType: "custom",
				boardState: {
					"@type": "CustomBoardStateV1",
					customBoardId: "blacksmith-bulk-modify-columns",
					childSetDescription: {
						type: "withReplacedColumns",
						parent: { type: "parentPlaceholder" },
						replacedColumns: [
							{
								type: "renamedColumn",
								columnName: "origin",
								newColumnName: "ORIGIN",
							},
						],
					},
					columnsUsedByBoard: ["origin"],
					externalSetsByName: {},
					internalState: {
						removedColumnNames: [],
						renamedColumns: { origin: "ORIGIN" },
						reorderedColumns: null,
					},
				},
				parameters: { parameters: {} },
			},
		)
	).json();
	expect(normalized.ref.head.id).not.toBe(inserted.ref.head.id);

	const limited = await (
		await call(
			`/contour/api/results/v2/v2/refs/${delta.id.rid}/nodes/${normalized.ref.head.id}/compute-from-board`,
			"POST",
			{
				descriptionToCompute: {
					type: "limit",
					limit: 1000,
					parent: {
						type: "refIdentified",
						refRid: { rid: delta.id.rid },
						head: { id: normalized.ref.head.id },
						graphId: { id: delta.id.rid },
					},
				},
				resultQueryLimit: 1000,
			},
		)
	).json();
	expect(limited.jobSucceeded.jobId).toBeString();
	
	const stream = await call(
		`/contour/api/streaming-results/owning-rid/${delta.id.rid}/jobs/${limited.jobSucceeded.jobId}/stream`,
	);
	expect(stream.status).toBe(200);
	const data = await stream.json();
	expect(data.columns).toContain("ORIGIN");
});

test("custom preparation boards evaluate withAddedColumns expression ASTs", async () => {
	const { delta } = await createSession();
	const added = await (
		await call(
			`/contour/api/refs/${delta.id.rid}/${delta.version.version}/nodes?parentNodeId=${delta.head.id}`,
			"POST",
			{
				boardType: "custom",
				boardState: {
					"@type": "CustomBoardStateV1",
					customBoardId: "blacksmith-add-column",
					childSetDescription: {
						type: "withAddedColumns",
						parent: { type: "parentPlaceholder" },
						columns: [
							{
								"@class": "com.palantir.contour.api.ExpressionColumnInfo",
								name: "route_label",
								expressionAst: {
									type: "BINARY_EXPRESSION",
									operation: "CONCATENATE",
									left: {
										type: "BINARY_EXPRESSION",
										operation: "CONCATENATE",
										left: { type: "COLUMN_EXPRESSION", value: "origin" },
										right: { type: "STRING_LITERAL", value: "-" },
									},
									right: { type: "COLUMN_EXPRESSION", value: "dest" },
								},
							},
							{
								"@class": "com.palantir.contour.api.ExpressionColumnInfo",
								name: "delay_plus_one",
								expressionAst: {
									type: "BINARY_EXPRESSION",
									operation: "ADD",
									left: { type: "COLUMN_EXPRESSION", value: "delay_min" },
									right: { type: "INTEGER_LITERAL", value: 1 },
								},
							},
						],
					},
					columnsUsedByBoard: ["origin", "dest", "delay_min"],
					externalSetsByName: {},
					internalState: {},
				},
				parameters: { parameters: {} },
			},
		)
	).json();
	const computeResponse = await call(
		`/contour/api/results/v2/v2/refs/${delta.id.rid}/nodes/${added.ref.head.id}/compute-from-board`,
		"POST",
		{
			descriptionToCompute: {
				type: "limit",
				limit: 5,
				parent: {
					type: "refIdentified",
					refRid: { rid: delta.id.rid },
					head: { id: added.ref.head.id },
					graphId: { id: delta.id.rid },
				},
			},
			resultQueryLimit: 5,
		},
	);
	expect(computeResponse.status).toBe(200);
	const computed = await computeResponse.json();
	const stream = await call(
		`/contour/api/streaming-results/owning-rid/${delta.id.rid}/jobs/${computed.jobSucceeded.jobId}/stream`,
	);
	expect(stream.status).toBe(200);
	const data = await stream.json();
	const routeIndex = data.columns.indexOf("route_label");
	const distanceIndex = data.columns.indexOf("delay_plus_one");
	expect(routeIndex).toBeGreaterThanOrEqual(0);
	expect(distanceIndex).toBeGreaterThanOrEqual(0);
	expect(data.columnTypes[routeIndex]).toEqual({ type: "STRING" });
	expect(data.columnTypes[distanceIndex]).toEqual({ type: "INTEGER" });
	expect(data.results[routeIndex][0]).toMatch(/^[A-Z]{3}-[A-Z]{3}$/);
	expect(data.results[distanceIndex][0]).toBeGreaterThan(1);
});

test("copy and rename produce an independent ref", async () => {
	const { delta } = await createSession();
	const copy = await (
		await call(
			`/contour/api/refs/${delta.id.rid}/${delta.version.version}/copy?parentRid=ri.blacksmith.main.document.copy`,
			"POST",
		)
	).json();
	expect(copy.id.rid).not.toBe(delta.id.rid);
	expect(copy.version).toEqual({ version: 1 });
	const renamed = await (
		await call(
			`/contour/api/refs/${copy.id.rid}/1/metadata/name/${encodeURIComponent("Copy of prep")}`,
			"PUT",
		)
	).json();
	expect(renamed.name).toBe("Copy of prep");
	expect(renamed.version).toEqual({ version: 2 });
	const original = await (
		await call(`/contour/api/refs/${delta.id.rid}`)
	).json();
	expect(original.name).toBe("Preparing flights");
});

test("duplicating a session copies its blob under a new rid", async () => {
	const { document, session } = await createSession();
	const copy = `ri.blacksmith.main.document.${crypto.randomUUID()}`;
	const duplicated = await call(
		`/blobster/api/salt/duplicate?rid=${copy}&parent=ri.compass.main.folder.datasets&source=${document}&filename=Copy`,
		"POST",
		{},
	);
	expect(duplicated.status).toBe(200);
	const token = await (await call(`/blobster/api/salt/${copy}/token`)).json();
	expect(token).toEqual(session);
	const missing = await call(
		`/blobster/api/salt/duplicate?rid=ri.blacksmith.main.document.x&parent=ri.compass.main.folder.datasets&source=ri.blacksmith.main.document.none&filename=Copy`,
		"POST",
		{},
	);
	expect(missing.status).toBe(404);
});

test("touching a resource refreshes it and unknown resources 404", async () => {
	const { document } = await createSession();
	const before = await (await call(`/compass/api/resources/${document}`)).json();
	await Bun.sleep(5);
	expect((await call(`/compass/api/resources/${document}/touch`, "POST")).status).toBe(200);
	const after = await (await call(`/compass/api/resources/${document}`)).json();
	expect(after.modified.time >= before.modified.time).toBe(true);
	expect(
		(await call("/compass/api/resources/ri.blacksmith.main.document.none/touch", "POST")).status,
	).toBe(404);
});

test("the owner holds contour operations on a preparation", async () => {
	const { document } = await createSession();
	const operations = await (
		await call(`/multipass/api/authz/operations/${document}`)
	).json();
	expect(operations).toContain("contour:read");
	expect(operations).toContain("contour:write");
});
