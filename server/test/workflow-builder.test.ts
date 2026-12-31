import { expect, test } from "bun:test";
import type { Ctx, Service } from "../router";
import { kvGet } from "../db";
import { me, resources } from "../lib/store";
import flow from "../services/flow";
import workflowBuilder, { tickWorkflows } from "../services/workflow-builder";

const call = async (
	service: Service,
	path: string,
	method: string,
	input: unknown = {},
) => {
	const url = new URL(`http://localhost${path}`);
	const res = await service.handle({
		path: url.pathname,
		url,
		method,
		req: new Request(url, { method }),
		body: async () => input,
	} satisfies Ctx);
	expect(res).toBeDefined();
	return res as Response;
};

const wf = "/workflow-builder/api/workflow";

const post = async (path: string, input: unknown = {}, method = "POST") => {
	const res = await call(workflowBuilder, `${wf}${path}`, method, input);
	return { status: res.status, body: await res.json() };
};

const get = async (path: string) => {
	const res = await call(workflowBuilder, `${wf}${path}`, "GET");
	return { status: res.status, body: await res.json() };
};

test("workflow-builder creates a workflow with an initial main commit", async () => {
	const created = await post("", {
		name: "approval workflow",
		parentFolder: "ri.compass.main.folder.test",
		ontologyRids: ["ri.ontology.main.ontology.fossantir"],
	});
	expect(created.status).toBe(200);
	const rid = created.body.workflowMetadata.rid as string;
	expect(rid).toStartWith("ri.workflow-builder.main.workflow.");
	expect(created.body.workflowMetadata.ontologyRids).toHaveLength(1);

	expect(resources.find((r) => r.rid === rid)).toMatchObject({
		name: "approval workflow",
		type: "workflow",
		parent: "ri.compass.main.folder.test",
	});

	const loaded = await get(`/${rid}`);
	expect(loaded.body.workflowMetadata.rid).toBe(rid);

	const branch = await post(`/${rid}/branch`, { branch: { type: "main" } });
	expect(branch.body.data.branch.foundryBranch).toEqual({ type: "main" });
	expect(branch.body.data.headCommit.metadata.parentHashes).toEqual([]);
	expect(branch.body.data.headCommit.snapshot.definition).toMatchObject({
		triggerAndLogic: [],
		sharedGroupedTransforms: [],
	});

	expect((await get("/ri.workflow-builder.main.workflow.nope")).status).toBe(404);
});

test("workflow-builder saves commits, history, branches and releases", async () => {
	const rid = (await post("", { name: "history" })).body.workflowMetadata.rid;
	const first = (await post(`/${rid}/branch`, { branch: { type: "main" } })).body.data
		.headCommit;
	const snapshot = {
		...first.snapshot,
		display: { ...first.snapshot.display, nodes: [{ type: "text" }] },
	};
	const committed = await post(`/${rid}/branch/commit`, {
		branch: { type: "main" },
		expectedHead: first.metadata.hash,
		snapshot,
		message: "second",
	});
	expect(committed.status).toBe(200);
	const second = committed.body.data.headCommit;
	expect(second.metadata.parentHashes).toEqual([first.metadata.hash]);
	expect(second.snapshot.display.nodes).toHaveLength(1);

	const stale = await post(`/${rid}/branch/commit`, {
		branch: { type: "main" },
		expectedHead: first.metadata.hash,
		snapshot,
		message: "stale",
	});
	expect(stale.status).toBe(409);

	const history = await get(
		`/${rid}/commit/${second.metadata.hash}/history?filter=ALL_COMMITS&pageSize=20`,
	);
	expect(history.body.commits.map((c: { hash: string }) => c.hash).sort()).toEqual(
		[first.metadata.hash, second.metadata.hash].sort(),
	);

	const meta = await post(`/${rid}/branchMetadata`, { branch: { type: "main" } });
	expect(meta.body.data.headCommit).toBe(second.metadata.hash);

	const feature = await post(`/${rid}/branch`, {
		branch: { type: "branch", branch: "ri.branch.feature" },
	});
	expect(feature.body.data.headCommit.metadata.hash).toBe(second.metadata.hash);
	const base = await post(`/${rid}/merge-base`, {
		left: { type: "branch", branch: { type: "main" } },
		right: { type: "branch", branch: { type: "branch", branch: "ri.branch.feature" } },
	});
	expect(base.body.mergeBase).toBe(second.metadata.hash);
	const listed = await get(`/${rid}/branches`);
	expect(listed.body.branches).toHaveLength(2);

	const latest = await post(`/release/latestVersion/${rid}`, { branch: { type: "main" } }, "PUT");
	expect(latest.body).toEqual({});
	const released = await post(`/release/async/${rid}`, {
		version: "0.0.1",
		branch: { type: "main" },
		expectedHead: second.metadata.hash,
	});
	expect(released.body.release.commitHash).toBe(second.metadata.hash);
	const next = await post(`/release/latestVersion/${rid}`, { branch: { type: "main" } }, "PUT");
	expect(next.body.latestVersion).toBe("0.0.1");
	const tagged = await get(
		`/${rid}/commit/${second.metadata.hash}/history?filter=TAGGED_COMMITS_ONLY&pageSize=1`,
	);
	expect(tagged.body.commits[0]).toMatchObject({ tag: "0.0.1", tagOutcome: "SUCCESS" });
	const release = await get(`/release/${rid}/0.0.1`);
	expect(release.body.release.status.type).toBe("succeeded");
});

test("workflow-builder worktrees autosave with version conflict detection", async () => {
	const rid = (await post("", { name: "worktree" })).body.workflowMetadata.rid;
	const head = (await post(`/${rid}/branch`, { branch: { type: "main" } })).body.data
		.headCommit;
	const worktreePost = async (path: string, input: unknown) => {
		const res = await call(workflowBuilder, `/workflow-builder/api${path}`, "POST", input);
		return { status: res.status, body: await res.json() };
	};
	expect((await worktreePost(`/workflow/worktree/${rid}`, { branch: { type: "main" } })).body).toBeNull();

	const saved = await worktreePost(`/workflow/worktree/${rid}/set`, {
		branch: { type: "main" },
		snapshot: head.snapshot,
		baseCommit: head.metadata.hash,
	});
	expect(saved.status).toBe(200);
	const loaded = await worktreePost(`/workflow/worktree/${rid}`, { branch: { type: "main" } });
	expect(loaded.body).toMatchObject({
		baseCommit: head.metadata.hash,
		worktreeVersion: saved.body.worktreeVersion,
	});

	const conflict = await worktreePost(`/workflow/worktree/${rid}/set`, {
		branch: { type: "main" },
		snapshot: head.snapshot,
		baseCommit: head.metadata.hash,
		previousWorktreeVersion: "stale",
	});
	expect(conflict.status).toBe(409);
	expect(conflict.body.errorName).toBe("WorkflowBuilder:WorktreeVersionConflict");

	const feature = { type: "branch", branch: "ri.branch.feature" };
	expect((await worktreePost(`/workflow/worktree/${rid}`, { branch: feature })).body).toBeNull();
	const cleared = await worktreePost(`/workflow/worktree/${rid}/clear`, { branch: { type: "main" } });
	expect(cleared.status).toBe(200);
	expect((await worktreePost(`/workflow/worktree/${rid}`, { branch: { type: "main" } })).body).toBeNull();
});

test("workflow-builder serves transforms, checks and unscheduled execution history", async () => {
	const rid = (await post("", { name: "checks" })).body.workflowMetadata.rid;
	const transforms = await post("/transformations/all", {
		workflowRid: rid,
		version: { type: "branch", branch: { type: "main" } },
	});
	expect(transforms.body.allTransformDefinitions.length).toBeGreaterThan(0);
	const check = await post(`/checks/${rid}/check-releasable`, { branch: { type: "main" } });
	expect(check.body.result.type).toBe("success");
	const executions = await post(
		"/execution-history/executions",
		{ workflowRid: rid, triggerId: "t", branchRid: null },
		"PUT",
	);
	expect(executions.body.executions).toEqual([]);
});

const scheduledSnapshot = (transforms: unknown[], paused = false) => ({
	definition: {
		triggerAndLogic: [
			{
				trigger: {
					instantiatedTransform: {
						id: "trigger-1",
						transformId: "scheduledExecution",
						transformVersion: { major: 1 },
						arguments: {
							cronExpression: {
								type: "primitive",
								primitive: {
									type: "literal",
									literal: { type: "string", string: { value: "0 * * * *" } },
								},
							},
							timeZone: {
								type: "primitive",
								primitive: { type: "timeZone", timeZone: { timeZoneId: "UTC" } },
							},
						},
					},
				},
				logic: { instantiatedTransforms: transforms, innerGroupedTransforms: [] },
			},
		],
		sharedGroupedTransforms: [],
		arguments: {},
	},
	display: { nodes: [], watchlists: [] },
});

const releasedWorkflow = async (transforms: unknown[]) => {
	const rid = (await post("", { name: "scheduled" })).body.workflowMetadata.rid;
	const head = (await post(`/${rid}/branch`, { branch: { type: "main" } })).body.data
		.headCommit.metadata.hash;
	const committed = await post(`/${rid}/branch/commit`, {
		branch: { type: "main" },
		expectedHead: head,
		snapshot: scheduledSnapshot(transforms),
		message: "schedule",
	});
	await post(
		`/release/async/${rid}`,
		{
			version: "0.0.1",
			branch: { type: "main" },
			expectedHead: committed.body.data.headCommit.metadata.hash,
		},
	);
	return rid as string;
};

const executionsOf = async (rid: string) =>
	(
		await post("/execution-history/executions", {
			workflowRid: rid,
			triggerId: "trigger-1",
			branchRid: "main",
		}, "PUT")
	).body;

const literal = (value: string) => ({
	type: "primitive",
	primitive: { type: "literal", literal: { type: "string", string: { value } } },
});

test("workflow-builder runs released time triggers and records executions", async () => {
	const rid = await releasedWorkflow([
		{
			id: "t1",
			transformId: "literalIdentity",
			transformVersion: { major: 1 },
			arguments: { literal: literal("hello") },
		},
	]);
	const later = new Date(Date.now() + 3 * 3600_000);
	const published = await post(`/${rid}/branch`, { branch: { type: "main" } });
	expect(
		published.body.data.headCommit.outputResources.triggerResources["trigger-1"][0].type,
	).toBe("monitor");
	await tickWorkflows(later);
	const { executions } = await executionsOf(rid);
	expect(executions).toHaveLength(1);
	expect(executions[0].status.type).toBe("success");
	expect(executions[0].observabilityMetadata.logicExecutionId.type).toBe("available");
	const details = await post("/execution-history/execution-details", {
		workflowRid: rid,
		triggerId: "trigger-1",
		foundryTraceId: executions[0].observabilityMetadata.foundryTraceId,
	}, "PUT");
	expect(details.body.logicExecutionId).toBe(executions[0].id);

	await tickWorkflows(later);
	expect((await executionsOf(rid)).executions).toHaveLength(executions.length);
});

test("workflow-builder records failed runs and honors pause and unreleased workflows", async () => {
	const failing = await releasedWorkflow([
		{ id: "t1", transformId: "doesNotExist", arguments: {} },
	]);
	const paused = await releasedWorkflow([]);
	await post(`/operator/${paused}/pause-trigger`, { triggerId: "trigger-1", paused: true });
	const unreleased = (await post("", { name: "draft" })).body.workflowMetadata.rid;
	await tickWorkflows(new Date(Date.now() + 2 * 3600_000));
	const failed = (await executionsOf(failing)).executions;
	expect(failed.length).toBeGreaterThan(0);
	expect(failed[0].status.type).toBe("failure");
	expect(failed[0].status.failure.errorDetails[0].safeMessage).toContain("t1");
	expect((await executionsOf(paused)).executions).toHaveLength(0);
	expect((await executionsOf(unreleased)).executions).toHaveLength(0);
});

test("workflow-builder user settings and llm flags have the shapes expected by the graph client", async () => {
	const loaded = await call(flow, "/flow/api/workflow-builder-user-settings", "GET");
	expect(await loaded.json()).toMatchObject({
		edgeDisplayType: { type: "corner", corner: {} },
		actionTypeInputObjectTypeEdgesDisplay: {
			type: "showOnSelection",
			showOnSelection: {},
		},
		linkedObjectTypeEdgesDisplay: {
			type: "showOnSelection",
			showOnSelection: {},
		},
		ontologySearchRestriction: {
			type: "resultsFromAllOntologies",
			resultsFromAllOntologies: {},
		},
	});

	const saved = await call(flow, "/flow/api/workflow-builder-user-settings", "PUT", {
		edgeDisplayType: { type: "curved", curved: {} },
	});
	expect(saved.status).toBe(200);
	expect(await saved.json()).toEqual({});

	const reloaded = await call(flow, "/flow/api/workflow-builder-user-settings", "GET");
	expect(await reloaded.json()).toMatchObject({
		edgeDisplayType: { type: "curved", curved: {} },
	});
	expect(
		await kvGet("workflow-builder-user-settings", `user:${me.id}`),
	).toMatchObject({ edgeDisplayType: { type: "curved", curved: {} } });

	const aipEnabled = await call(flow, "/flow/api/aip-enabled", "POST");
	const flags = await aipEnabled.json();
	expect(typeof flags.enabled).toBe("boolean");
	expect(flags.aipEnabled).toBe(flags.enabled);
});

const commitAndRelease = async (snapshot: unknown) => {
	const rid = (await post("", { name: "engine" })).body.workflowMetadata.rid;
	const head = (await post(`/${rid}/branch`, { branch: { type: "main" } })).body.data
		.headCommit.metadata.hash;
	const committed = await post(`/${rid}/branch/commit`, {
		branch: { type: "main" },
		expectedHead: head,
		snapshot,
		message: "engine",
	});
	await post(`/release/async/${rid}`, {
		version: "0.0.1",
		branch: { type: "main" },
		expectedHead: committed.body.data.headCommit.metadata.hash,
	});
	return rid as string;
};

const objectTrigger = (transformId: string, extra: Record<string, unknown> = {}) => ({
	id: "trigger-1",
	transformId,
	arguments: {
		objectSet: {
			type: "primitive",
			primitive: { type: "objectSet", objectSet: { objectType: "wfTicket" } },
		},
		...extra,
	},
});

const objectSnapshot = (trigger: unknown, entry: Record<string, unknown>) => ({
	definition: {
		triggerAndLogic: [{ trigger: { instantiatedTransform: trigger }, ...entry }],
		sharedGroupedTransforms: [] as unknown[],
		arguments: {},
	},
	display: { nodes: [], watchlists: [] },
});

const readStatus = {
	id: "read",
	transformId: "readObjectProperty",
	arguments: {
		object: { type: "transformOutput", transformOutput: { id: "trigger-1", parameterId: "object" } },
		property: literal("status"),
	},
};

const edit = (kind: "create" | "modify" | "delete", after: Record<string, string> | null) => ({
	kind,
	typeId: "wfTicket",
	typeRid: "ri.ontology.main.object-type.wf-ticket",
	primaryKey: "T-1",
	primaryKeyField: "id",
	objectRid: "ri.phonograph2-objects.main.object.t-1",
	before: kind === "create" ? null : { id: "T-1", status: "open", owner: "a" },
	after,
});

const scheduledEntry = (entry: Record<string, unknown>, groups: unknown[] = []) => {
	const base = scheduledSnapshot([]);
	return {
		...base,
		definition: {
			...base.definition,
			triggerAndLogic: [{ ...base.definition.triggerAndLogic[0], ...entry }],
			sharedGroupedTransforms: groups,
		},
	};
};

test("workflow-builder check reports unknown transforms, missing arguments and bad cron", async () => {
	const rid = (await post("", { name: "typed checks" })).body.workflowMetadata.rid;
	const good = scheduledSnapshot([
		{ id: "t1", transformId: "literalIdentity", arguments: { literal: literal("x") } },
	]);
	const ok = await post(`/checks/${rid}/check`, { snapshot: good, branch: { type: "main" } });
	expect(ok.body.result.type).toBe("success");
	expect(ok.body.result.success.transforms.t1.lambdaParameterResults).toEqual({});
	expect(ok.body.result.success.transforms["trigger-1"]).toBeDefined();

	const bad = scheduledSnapshot([
		{ id: "t1", transformId: "nope", arguments: {} },
		{ id: "t2", transformId: "literalIdentity", arguments: {} },
		{
			id: "t3",
			transformId: "literalIdentity",
			arguments: {
				literal: { type: "transformOutput", transformOutput: { id: "gone", parameterId: "output" } },
			},
		},
	]);
	const trigger = (bad.definition.triggerAndLogic[0] as any).trigger.instantiatedTransform;
	trigger.arguments.cronExpression = literal("not a cron");
	const failed = await post(`/checks/${rid}/check`, { snapshot: bad, branch: { type: "main" } });
	const { error } = failed.body.result;
	expect(failed.body.result.type).toBe("error");
	expect(error.globalErrors).toEqual([]);
	expect(error.transforms.t1.error.errors[0].type).toBe("transformNotFound");
	expect(error.transforms.t2.error.errors[0].generic.message).toContain("literal");
	expect(error.transforms.t3.error.errors[0].type).toBe("transformOutputDoesNotExist");
	expect(error.transforms["trigger-1"].error.errors[0].generic.message).toContain("cron");
	expect(error.transforms.t2.error.lambdaParameterResults).toEqual({});
});

test("workflow-builder diff lists parameter level modifications and group changes", async () => {
	const left = scheduledSnapshot([
		{ id: "t1", transformId: "literalIdentity", arguments: { literal: literal("a") } },
	]);
	const right = scheduledEntry(
		{
			logic: {
				instantiatedTransforms: [
					{
						id: "t1",
						transformId: "literalIdentity",
						arguments: { literal: literal("b"), extra: literal("c") },
					},
				],
				innerGroupedTransforms: [],
			},
		},
		[{ definition: { id: "g1" }, innerTransforms: [] }],
	);
	const diff = await post("/diff/snapshots", { left, right }, "PUT");
	const modified = diff.body.definitionDiff.instantiatedTransformChanges.find(
		(change: any) => change.type === "transformModified",
	);
	expect(modified.transformModified.modifications.map((m: any) => m.type).sort()).toEqual([
		"parameterAdded",
		"parameterModified",
	]);
	expect(diff.body.definitionDiff.groupedTransformChanges).toEqual([
		{ type: "groupAdded", groupAdded: { transformId: "g1" } },
	]);
});

test("workflow-builder object triggers run per edited object with the object as input", async () => {
	const { emitObjectEdit, flushObjectEdits } = await import("../lib/object-changes");
	const added = await commitAndRelease(
		objectSnapshot(objectTrigger("whenObjectAddedToObjectSetExecutePerObject"), {
			logic: { instantiatedTransforms: [readStatus], innerGroupedTransforms: [] },
			output: { id: "read", parameter: "output" },
		}),
	);
	const modified = await commitAndRelease(
		objectSnapshot(
			objectTrigger("whenObjectInObjectSetModifiedExecutePerObject", {
				propertiesModifiedType: literal("some_properties_modified"),
				properties: {
					type: "composite",
					composite: { type: "list", list: { elements: [literal("status")] } },
				},
			}),
			{ logic: { instantiatedTransforms: [readStatus], innerGroupedTransforms: [] } },
		),
	);
	await emitObjectEdit(edit("create", { id: "T-1", status: "open", owner: "a" }));
	await emitObjectEdit(edit("modify", { id: "T-1", status: "open", owner: "b" }));
	await emitObjectEdit(edit("modify", { id: "T-1", status: "done", owner: "b" }));
	await emitObjectEdit({ ...edit("create", { id: "X" }), typeId: "other", typeRid: "ri.other" });
	await flushObjectEdits();
	const addedRuns = (await executionsOf(added)).executions;
	expect(addedRuns).toHaveLength(1);
	expect(addedRuns[0].status.type).toBe("success");
	expect(addedRuns[0].objectRid).toBe("ri.phonograph2-objects.main.object.t-1");
	const modifiedRuns = (await executionsOf(modified)).executions;
	expect(modifiedRuns).toHaveLength(1);
	expect(modifiedRuns[0].status.type).toBe("success");
	const triggerId = addedRuns[0].triggerId;
	const latest = await post(
		"/execution-history/latest-object-runs",
		{ workflowRid: added, triggerId, startTime: new Date(Date.now() - 3600000).toISOString() },
		"PUT",
	);
	expect(latest.body.objects).toEqual([
		expect.objectContaining({ objectRid: "ri.phonograph2-objects.main.object.t-1", status: "SUCCESS" }),
	]);
	const future = await post(
		"/execution-history/latest-object-runs",
		{ workflowRid: added, triggerId, startTime: new Date(Date.now() + 60000).toISOString() },
		"PUT",
	);
	expect(future.body.objects).toEqual([]);
});

test("workflow-builder runs grouped transforms, fallbacks and all-object schedules", async () => {
	const grouped = await commitAndRelease(
		scheduledEntry(
			{
				logic: {
					instantiatedTransforms: [
						{ id: "call", transformId: "g1", arguments: { value: literal("hi") } },
					],
					innerGroupedTransforms: [],
				},
				output: { id: "call", parameter: "result" },
			},
			[
				{
					definition: { id: "g1" },
					innerTransforms: [
						{
							id: "inner",
							transformId: "literalIdentity",
							arguments: {
								literal: { type: "reference", reference: { parameterId: "value" } },
							},
						},
					],
					outputBindings: [
						{
							innerInstantiatedTransformId: "inner",
							innerOutputParameterId: "output",
							outerParameterId: "result",
						},
					],
				},
			],
		),
	);
	const fallbackEntry = (literalArgument: unknown) =>
		scheduledEntry({
			logic: {
				instantiatedTransforms: [{ id: "t1", transformId: "doesNotExist", arguments: {} }],
				innerGroupedTransforms: [],
			},
			fallback: {
				instantiatedTransform: {
					id: "fb",
					transformId: "literalIdentity",
					arguments: { literal: literalArgument },
				},
				innerGroupedTransforms: [],
			},
		});
	const fallback = await commitAndRelease(
		fallbackEntry({
			type: "transformOutput",
			transformOutput: { id: "trigger-1", parameterId: "failureMessage" },
		}),
	);
	const brokenFallback = await commitAndRelease(
		fallbackEntry({
			type: "transformOutput",
			transformOutput: { id: "trigger-1", parameterId: "unknownInput" },
		}),
	);
	const everyObject = await commitAndRelease(
		objectSnapshot(objectTrigger("runOnAllObjectsInObjectSet", { cronExpression: literal("0 * * * *") }), {
			logic: { instantiatedTransforms: [readStatus], innerGroupedTransforms: [] },
		}),
	);
	const loaded: string[] = [];
	await tickWorkflows(new Date(Date.now() + 5 * 3600_000), {
		loadObjects: async (query) => {
			loaded.push(query.objectType);
			return [
				{ objectType: "wfTicket", primaryKey: "1", properties: { status: "open" } },
				{ objectType: "wfTicket", primaryKey: "2", properties: { status: "done" } },
			];
		},
	});
	const groupedRuns = (await executionsOf(grouped)).executions;
	expect(groupedRuns[0].status.type).toBe("success");
	const messages = async (rid: string) =>
		(await executionsOf(rid)).executions[0].status.failure.errorDetails.map(
			(detail: any) => detail.safeMessage as string,
		);
	expect((await messages(fallback)).some((m: string) => m.startsWith("fallback:"))).toBe(false);
	expect((await messages(brokenFallback)).some((m: string) => m.startsWith("fallback:"))).toBe(true);
	expect(loaded).toContain("wfTicket");
	const objectRuns = (await executionsOf(everyObject)).executions;
	expect(objectRuns).toHaveLength(2);
	expect(objectRuns.every((run: any) => run.status.type === "success")).toBe(true);
});
