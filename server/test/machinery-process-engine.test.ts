import { expect, test } from "bun:test";
import { recordsNow } from "../lib/dataset-records";
import { flushObjectEdits } from "../lib/object-changes";
import { files, resources, schemas, transactions } from "../lib/store";
import machinery, { runDueTimers } from "../services/machinery";
import { entryEdit } from "../services/objects-writeback";

const home = "ri.compass.main.folder.home";

const call = async (method: string, suffix: string, value?: unknown) => {
	const url = new URL(`http://localhost/machinery/api${suffix}`);
	const response = await machinery.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => value ?? {},
	} as never);
	if (!response) throw new Error(`Unhandled ${suffix}`);
	return response;
};

const seedTickets = () => {
	const name = `ticket-${crypto.randomUUID().slice(0, 8)}`;
	const rid = `ri.foundry.main.dataset.${name}`;
	const stamp = new Date().toISOString();
	resources.push({
		rid,
		name,
		type: "dataset",
		parent: home,
		createdBy: "test",
		createdAt: stamp,
		updatedAt: stamp,
	});
	schemas.push({
		datasetRid: rid,
		branchId: "master",
		fields: [
			{ name: "id", type: "STRING", nullable: false },
			{ name: "status", type: "STRING", nullable: true },
			{ name: "owner", type: "STRING", nullable: true },
		],
	});
	transactions.push({
		rid: `${rid}.txn1`,
		datasetRid: rid,
		branchId: "master",
		status: "COMMITTED",
		type: "SNAPSHOT",
		startedAt: stamp,
		closedAt: stamp,
	});
	const content = "id,status,owner\na,open,\nb,open,\n";
	files.push({
		datasetRid: rid,
		transactionRid: `${rid}.txn1`,
		path: "data.csv",
		sizeBytes: content.length,
		content,
	});
	return name;
};

const stateNode = (id: string, value: string) => ({
	id,
	type: "stateValue",
	data: { value },
});

const createProcess = async (name: string, edges: unknown[]) => {
	const created = await (
		await call("POST", "/v2/process/create", {
			folderRid: home,
			name: `${name} ${crypto.randomUUID().slice(0, 8)}`,
			definition: {
				type: "v2",
				v2: {
					nodes: [
						stateNode("n-open", "open"),
						stateNode("n-review", "review"),
						stateNode("n-done", "done"),
						stateNode("n-closed", "closed"),
					],
					edges,
				},
			},
		})
	).json();
	return created.rid as string;
};

const readRow = (typeId: string, id: string) =>
	recordsNow(`ri.foundry.main.dataset.${typeId}`).find((row) => row.id === id);

test("a three state process moves on object edits, records history and rejects invalid manual transitions", async () => {
	const typeId = seedTickets();
	const processRid = await createProcess("Ticket flow", [
		{
			id: "e-open-review",
			type: "stateToState",
			source: "n-open",
			target: "n-review",
			data: { guard: { property: "owner", operator: "isNotEmpty" } },
		},
		{
			id: "e-review-done",
			type: "stateToState",
			source: "n-review",
			target: "n-done",
			data: { manualOnly: true },
		},
	]);

	const created = await call(
		"POST",
		`/v2/process/${processRid}/instances/create`,
		{ typeId, primaryKey: "a", stateProperty: "status" },
	);
	expect(created.status).toBe(200);
	const instance = await created.json();
	expect(instance.state).toBe("open");
	const stateUrl = `/v2/process/${processRid}/instances/${instance.rid}`;

	expect(entryEdit(typeId, "modify", { id: "a", owner: "ann" }).ok).toBe(true);
	await flushObjectEdits();

	const state = await (await call("GET", `${stateUrl}/state`)).json();
	expect(state.state).toBe("review");
	expect(readRow(typeId, "a")).toMatchObject({ status: "review", owner: "ann" });

	const history = (await (await call("GET", `${stateUrl}/history`)).json())
		.history as Array<Record<string, unknown>>;
	expect(history.map((entry) => [entry.from, entry.to, entry.status])).toEqual([
		[null, "open", "applied"],
		["open", "review", "applied"],
	]);
	expect(history[1]).toMatchObject({
		transitionId: "e-open-review",
		trigger: { type: "objectEdit", editKind: "modify" },
	});
	expect(typeof history[1].at).toBe("string");

	const invalid = await call("POST", `${stateUrl}/transition`, { to: "open" });
	expect(invalid.status).toBe(409);
	expect(await invalid.json()).toMatchObject({
		errorName: "Default:Conflict",
	});
	expect((await (await call("GET", `${stateUrl}/state`)).json()).state).toBe(
		"review",
	);

	const manual = await call("POST", `${stateUrl}/transition`, { to: "done" });
	expect(manual.status).toBe(200);
	expect(await manual.json()).toMatchObject({
		status: "applied",
		trigger: { type: "manual" },
	});
	expect(readRow(typeId, "a")?.status).toBe("done");
	expect(
		(await (await call("GET", `${stateUrl}/history`)).json()).history,
	).toHaveLength(3);
});

test("timer transitions fire when due", async () => {
	const typeId = seedTickets();
	const processRid = await createProcess("Timer flow", [
		{
			id: "e-open-closed",
			type: "stateToState",
			source: "n-open",
			target: "n-closed",
			data: { timer: { cron: "* * * * * *", timeZone: "UTC" } },
		},
	]);
	const created = await (
		await call("POST", `/v2/process/${processRid}/instances/create`, {
			typeId,
			primaryKey: "b",
			stateProperty: "status",
		})
	).json();
	const stateUrl = `/v2/process/${processRid}/instances/${created.rid}`;
	expect(Object.keys(created.timers)).toEqual(["e-open-closed"]);

	await runDueTimers(new Date(Date.now() + 5000));

	const state = await (await call("GET", `${stateUrl}/state`)).json();
	expect(state.state).toBe("closed");
	expect(readRow(typeId, "b")?.status).toBe("closed");
	const history = (await (await call("GET", `${stateUrl}/history`)).json())
		.history as Array<Record<string, unknown>>;
	expect(history.at(-1)).toMatchObject({
		from: "open",
		to: "closed",
		trigger: { type: "timer" },
	});
});

test("instances reject unknown state properties and missing objects", async () => {
	const typeId = seedTickets();
	const processRid = await createProcess("Validation flow", []);
	const unknownProperty = await call(
		"POST",
		`/v2/process/${processRid}/instances/create`,
		{ typeId, primaryKey: "a", stateProperty: "missing" },
	);
	expect(unknownProperty.status).toBe(400);
	const missing = await call(
		"POST",
		`/v2/process/${processRid}/instances/create`,
		{ typeId, primaryKey: "nope", stateProperty: "status" },
	);
	expect(missing.status).toBe(404);
});
