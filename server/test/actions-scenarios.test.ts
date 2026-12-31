import { expect, test } from "bun:test";
import { pg } from "../db";
import type { Ctx, Service } from "../router";
import actionsService from "../services/actions";

const call = async (
	service: Service,
	method: string,
	path: string,
	body: unknown = {},
) => {
	const url = new URL(`http://localhost${path}`);
	const response = await service.handle({
		path,
		url,
		method,
		req: new Request(url, { method }),
		body: async () => body,
	} satisfies Ctx);
	expect(response).toBeDefined();
	if (!response) throw new Error(`no response for ${method} ${path}`);
	const data = await response.json();
	return { response, data };
};

test("scenarios track applied action edits and merge metadata", async () => {
	const created = await call(
		actionsService,
		"POST",
		"/actions/api/actions/scenarios",
		{
			owningRid: "ri.foundry.main.dataset.airports",
		},
	);
	const scenarioRid = created.data.scenarioRid as string;
	const actionTypeRid = "ri.actions.main.action-type.modify-airports";
	const applied = await call(actionsService, "POST", "/actions/api/actions", {
		actionTypeRid,
		maybeScenarioRid: scenarioRid,
		parameters: {
			"ri.actions.main.parameter.modify-airports.objectRid":
				"ri.phonograph2-objects.main.object.airports.JFK",
			"ri.actions.main.parameter.modify-airports.city": "New York City",
		},
	});
	expect(applied.data.actionRid).toStartWith("ri.actions.main.action.");

	const scenarioActions = await call(
		actionsService,
		"GET",
		`/actions/api/actions/scenarios/${encodeURIComponent(scenarioRid)}/actions`,
	);
	expect(scenarioActions.data.values).toHaveLength(1);
	expect(scenarioActions.data.values[0].actionRid).toBe(applied.data.actionRid);

	const editedTypes = await call(
		actionsService,
		"POST",
		"/actions/api/scenarios/get-scenario-edited-entity-types",
		{ scenarioRid },
	);
	expect(editedTypes.data.entityTypeRids).toEqual([
		{ type: "objectTypeRid", objectTypeRid: "ri.ontology.main.object-type.airports" },
	]);

	const edits = await call(
		actionsService,
		"POST",
		"/actions/api/scenarios/get-scenario-edits",
		{ scenarioRid },
	);
	expect(edits.data.edits[0].modifyObject.objectLocator.primaryKey.code.string).toBe("JFK");
	expect(edits.data.edits[0].modifyObject.properties.city.string).toBe("New York City");

	const rebase = await call(
		actionsService,
		"POST",
		`/actions/api/actions/scenarios/${encodeURIComponent(scenarioRid)}/rebase`,
	);
	expect(rebase.data.rebasedAt).toBeString();
	expect(rebase.data.edits).toHaveLength(1);

	const merge = await call(
		actionsService,
		"POST",
		`/actions/api/actions/scenarios/${encodeURIComponent(scenarioRid)}/attemptMerge`,
	);
	expect(merge.data.status).toBe("MERGED");
	expect(merge.data.mergedAt).toBeString();
	const metadata = await call(actionsService, "GET", `/actions/api/actions/scenarios/${scenarioRid}`);
	expect(metadata.data).toMatchObject({ scenarioRid, status: "MERGED", actionRids: [applied.data.actionRid], edits: merge.data.edits });

	for (let attempt = 0; attempt < 20; attempt++) {
		const rows =
			await pg`select action_rids from action_scenarios where scenario_rid = ${scenarioRid}`;
		if (rows[0]?.action_rids?.includes(applied.data.actionRid)) break;
		await Bun.sleep(25);
	}
	expect(
		(
			await pg`select action_rid from action_records where action_rid = ${applied.data.actionRid}`
		)[0]?.action_rid,
	).toBe(applied.data.actionRid);

	const code = `
		import actionsService from ${JSON.stringify(new URL("../services/actions.ts", import.meta.url).href)};
		const scenarioRid = ${JSON.stringify(scenarioRid)};
		const path = \`/actions/api/actions/scenarios/\${encodeURIComponent(scenarioRid)}/actions\`;
		const url = new URL(\`http://localhost\${path}\`);
		const response = await actionsService.handle({ path, url, method: "GET", req: new Request(url), body: async () => ({}) });
		console.log(JSON.stringify(await response.json()));
	`;
	const proc = Bun.spawn([process.execPath, "--eval", code], {
		env: process.env,
		stdout: "pipe",
		stderr: "pipe",
	});
	const [stdout, stderr, exitCode] = await Promise.all([
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
		proc.exited,
	]);
	expect(stderr).toBe("");
	expect(exitCode).toBe(0);
	const reloaded = JSON.parse(stdout.trim().split("\n").at(-1) as string);
	expect(reloaded.values[0].actionRid).toBe(applied.data.actionRid);
});

test("fallback staging-media and run routes return concrete responses", async () => {
	const staging = await call(
		actionsService,
		"POST",
		"/actions/api/actions/getStagingMediaSet",
		{},
	);
	expect(staging.response.status).toBe(200);
	expect(staging.data.mediaSetRid).toBeNull();
	const missing = await call(
		actionsService,
		"POST",
		"/actions/api/actions/getStagingMediaSet",
		{ actionTypeRid: "ri.actions.main.action-type.orders-cancel" },
	);
	expect(missing.response.status).toBe(404);
	expect(missing.data.errorName).toBe("Actions:ActionStagingMediaSetDoesNotExist");

	const runs = await call(
		actionsService,
		"POST",
		"/actions/api/actions/runs",
		{},
	);
	expect(runs.response.status).toBe(200);
	expect(runs.data.values).toEqual([]);
});
