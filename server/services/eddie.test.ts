import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { removeProvider, saveProvider } from "../lib/llm-providers";
import { createGlobalBranch } from "./branches";
import eddie, { builderPipeline } from "./eddie";

const call = async (path: string, method = "GET", payload = {}) => {
	const url = new URL(`http://localhost/eddie/api${path}`);
	const response = await eddie.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => payload,
	});
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response.json();
};

test("builder retains pipeline metadata and saved graph versions", async () => {
	const created = await call(
		"/pipelines-v2/create-with-initial-display",
		"POST",
		{
			createRequest: { name: "Regression pipeline", parentFolder: "project" },
		},
	);
	const rid = created.pipeline.rid;
	const sandboxId = created.initialSandbox.id;
	expect(created.pipeline.attribution.user).toBe(created.pipeline.createdBy);
	expect(created.pipeline.attribution.time).toBe(created.pipeline.createdAt);
	const information = await call(`/pipelines-v2/${rid}/all-information`);
	expect(information.pipeline.name).toBe("Regression pipeline");
	expect(information.pipeline.parentFolder).toBe("project");
	const workState = { display: { datasets: [{ rid: "dataset" }] } };
	await call(`/work-state/${rid}/${sandboxId}`, "POST", { workState });
	expect((await call(`/work-state/${rid}/${sandboxId}`)).workState).toEqual(
		workState,
	);
	const saved = await call(
		`/pipelines-v2/${rid}/sandboxes/${sandboxId}/push`,
		"POST",
		{
			display: workState.display,
			message: "Add dataset",
		},
	);
	const version = await call(
		`/pipelines-v2/${rid}/versions/${saved.newVersionId}`,
	);
	expect(version.details.id).toBe(saved.newVersionId);
	expect(version.display).toEqual(workState.display);
	expect(await call(`/work-state/${rid}/${sandboxId}`)).toBeNull();
	const graph = builderPipeline(rid);
	expect(graph?.sandbox?.currentDeployment).toBeNull();
	expect(graph?.sandbox?.eventTimeline.values[0].message).toBe("Add dataset");
	expect(
		Number.isNaN(
			Date.parse(graph?.sandbox?.eventTimeline.values[0].created.time ?? ""),
		),
	).toBe(false);
	const reloaded = await call(
		"/pipelines-v2/get-sandboxes-with-snapshots",
		"POST",
		{
			requests: [{ pipelineRid: rid, sandboxId }],
		},
	);
	expect(reloaded.sandboxes[0].display).toEqual(workState.display);
	expect(await call(`/pipelines-v2/${rid}/proposals/by-created-at`)).toEqual({
		proposals: [],
		pageToken: null,
	});
});

test("builder port preserves Logic metadata, drafts and version snapshots", async () => {
	const created = await call("/logic/create", "POST", {
		name: "Logic regression",
	});
	const rid = created.logic.rid;
	const sandbox = created.initialSandbox.id;
	expect(created.logic.mainSandbox).toBe(sandbox);
	const draftPath = `/logic-work-state/${rid}/${sandbox}`;
	const logicWorkState = {
		snapshot: { functions: [] },
		config: { retained: true },
	};
	await call(draftPath, "PUT", { logicWorkState });
	expect((await call(draftPath)).logicWorkState).toEqual(logicWorkState);
	const saved = await call(
		`/logic/${rid}/sandboxes/${sandbox}/push`,
		"POST",
		logicWorkState,
	);
	const version = await call(`/logic/${rid}/versions/${saved.newVersionId}`);
	expect(version.logic).toEqual(logicWorkState.snapshot);
	expect(version.configuration).toEqual(logicWorkState.config);
	expect(Number.isNaN(Date.parse(version.version.attribution.time))).toBe(
		false,
	);
	await call(draftPath, "DELETE");
	expect(await call(draftPath)).toBeNull();
});

test("builder branches, proposals, rebase and merge", async () => {
	const created = await call(
		"/pipelines-v2/create-with-initial-display",
		"POST",
		{
			createRequest: { name: "Branching pipeline", parentFolder: "project" },
		},
	);
	const rid = created.pipeline.rid;
	const mainId = created.initialSandbox.id;
	const branch = await call(
		`/pipelines-v2/${rid}/sandboxes/create-v3`,
		"POST",
		{
			name: "feature",
			fromSandbox: mainId,
		},
	);
	const branchId = branch.sandbox.id;
	const duplicate = await call(
		`/pipelines-v2/${rid}/sandboxes/create-v3`,
		"POST",
		{
			name: "feature",
			fromSandbox: mainId,
		},
	);
	expect(duplicate.errorCode).toBe("CONFLICT");
	const pushed = await call(
		`/pipelines-v2/${rid}/sandboxes/${branchId}/push`,
		"POST",
		{
			display: { datasets: [{ rid: "orders" }] },
			message: "Add orders",
		},
	);
	const { proposal } = await call(
		`/pipelines-v2/${rid}/proposals/create`,
		"POST",
		{
			proposalDetails: {
				name: "Merge feature",
				description: "",
				sourceSandbox: branchId,
				targetSandbox: mainId,
			},
		},
	);
	expect(proposal.proposalRid).toBe(`ri.eddie.main.proposal.${proposal.id}`);
	const fetched = await call(`/pipelines-v2/proposal/${proposal.proposalRid}`);
	expect(fetched.pipelineRid).toBe(rid);
	const diff = await call("/diff-tests/proposal/compute", "PUT", {
		proposalRid: proposal.proposalRid,
		leftPipelineVersion: pushed.newVersionId,
		rightPipelineVersion: pushed.newVersionId,
	});
	expect(diff.diff.displayDiff.type).toBe("none");
	expect(diff.reviewedChanges).toEqual({});
	const checks = await call(
		`/pipelines-v2/${rid}/proposals/${proposal.id}/check-status-compacted`,
	);
	expect(checks.checks.checks[0].deployable.status.type).toBe("success");
	const ancestor = await call(
		`/pipelines-v2/${rid}/versions/lowest-common-ancestor`,
		"POST",
		{
			left: branch.sandbox.version,
			right: pushed.newVersionId,
		},
	);
	expect(ancestor.commonAncestor).toBe(branch.sandbox.version);
	const rebased = await call(
		`/pipelines-v2/${rid}/sandboxes/${branchId}/rebase-v2`,
		"POST",
		{
			versionIdToRebaseOn: branch.sandbox.version,
			message: "Rebase",
		},
	);
	expect(rebased.errorName).toBe("PipelineBuilder:NothingToRebase");
	const forwarded = await call(
		`/pipelines-v2/${rid}/sandboxes/${mainId}/fast-forward`,
		"POST",
		{
			currentVersionId: created.initialSandbox.version,
			versionIdToFastForwardTo: pushed.newVersionId,
		},
	);
	expect(forwarded.newVersionId).toBe(pushed.newVersionId);
	expect(await call(`/${rid}/approval-policy`)).toEqual({
		policy: { type: "none", none: {} },
		currentUserCanSetApprovalPolicy: true,
	});
	const merged = await call(
		`/pipelines-v2/${rid}/proposals/${proposal.id}/merge-v2`,
		"POST",
	);
	expect(merged.proposal.status.type).toBe("merged");
});

test("logic history walks back from a version, newest first", async () => {
	const created = await call("/logic/create", "POST", { name: "History" });
	const rid = created.logic.rid;
	const sandbox = created.initialSandbox.id;
	const first = await call(`/logic/${rid}/sandboxes/${sandbox}/push`, "POST", {
		message: "one",
	});
	const second = await call(`/logic/${rid}/sandboxes/${sandbox}/push`, "POST", {
		message: "two",
	});
	const history = await call(
		`/logic/${rid}/versions/${second.newVersionId}/history?limit=20`,
	);
	expect(history.versions.map((v: { message: string }) => v.message)).toEqual([
		"two",
		"one",
		"Root",
	]);
	const limited = await call(
		`/logic/${rid}/versions/${first.newVersionId}/history?limit=1`,
	);
	expect(limited.versions).toHaveLength(1);
});

test("logic publish registers a function and bumps the version", async () => {
	const created = await call("/logic/create", "POST", { name: "Publish me" });
	const rid = created.logic.rid;
	const sandbox = created.initialSandbox.id;
	const empty = await call(`/logic/publish/${rid}/${sandbox}`, "POST", {});
	expect(empty.errorName).toBe("Logic:NoFunctionToPublish");
	const snapshot = {
		functions: [
			{
				definition: {
					id: "fn-1",
					displayName: "Publish me",
					arguments: { a: { apiName: "order", isOptional: false } },
					ontologyBinding: { apiName: "publishMeFn" },
				},
			},
		],
	};
	const saved = await call(`/logic/${rid}/sandboxes/${sandbox}/push`, "POST", {
		snapshot,
		message: "fn",
	});
	const fnPath = `/logic/${rid}/version/${saved.newVersionId}/logicFunction/fn-1`;
	expect((await call(fnPath)).logicFunction.definition.id).toBe("fn-1");
	expect((await call(`${fnPath}x`)).errorCode).toBe("NOT_FOUND");
	const checked = await call("/logic/checks/check-publishable", "POST", {
		functions: [{ definition: { id: "fn-1" } }],
	});
	expect(checked.resultsByFunction["fn-1"].type).toBe("publishable");
	const published = await call(`/logic/publish/${rid}/${sandbox}`, "POST", {
		currentVersionId: saved.newVersionId,
	});
	expect(published.type).toBe("success");
	expect(published.success.publishedFunctions[0].functionVersion).toBe("1.0.0");
	const again = await call(`/logic/publish/${rid}/${sandbox}`, "POST", {
		currentVersionId: saved.newVersionId,
	});
	expect(again.success.publishedFunctions[0].functionVersion).toBe("1.0.1");
	expect(
		again.success.publishedFunctions[0].functionRid ===
			published.success.publishedFunctions[0].functionRid,
	).toBe(true);
});

test("logic service covers sandboxes, proposals, diffs and resources", async () => {
	const created = await call("/logic/create", "POST", { name: "Logic branch" });
	const rid = created.logic.rid;
	const main = created.initialSandbox.id;
	const branch = await call(`/logic/${rid}/sandboxes/create-v2`, "POST", {
		name: "feature",
	});
	expect(branch.sandbox.version).toBe(created.initialVersion.id);
	await call(`/logic/${rid}/settings`, "POST", { settings: { pinned: true } });
	expect((await call(`/logic/${rid}/settings`)).settings.pinned).toBe(true);
	const pushed = await call(
		`/logic/${rid}/sandboxes/${branch.sandbox.id}/push`,
		"POST",
		{ message: "branch", snapshot: { functions: [] } },
	);
	expect(
		(await call(`/logic/${rid}/sandboxes/${branch.sandbox.id}/latest`)).sandbox
			.version,
	).toBe(pushed.newVersionId);
	expect(
		(await call(`/logic/${rid}/sandboxes/merge/checkConflicts`, "POST", {
			sourceSandbox: branch.sandbox.id,
			targetSandbox: main,
		})).type,
	).toBe("noConflicts");
	const merged = await call(`/logic/${rid}/sandboxes/merge`, "POST", {
		sourceSandbox: branch.sandbox.id,
		targetSandbox: main,
	});
	expect(merged.newVersion.parentId).toBe(created.initialVersion.id);
	const ancestor = await call(
		`/logic/${rid}/versions/lowest-common-ancestor`,
		"POST",
		{ versionIds: [pushed.newVersionId, merged.newVersionId] },
	);
	expect(ancestor.versionId).toBe(created.initialVersion.id);
	expect(
		(await call(
			`/logic/${rid}/version/${pushed.newVersionId}/logicFunction/fn/getResources`,
		)).resources,
	).toEqual([]);
	expect(
		(await call(
			`/logic/${rid}/sandboxes/${branch.sandbox.id}/replaceResources`,
			"POST",
		)).resources,
	).toEqual([]);
	expect(
		(
			await call(
				`/logic/${rid}/sandboxes/${branch.sandbox.id}/validateModelSwap`,
				"POST",
			)
		).result.type,
	).toBe("valid");
	const diff = await call("/logic/diff/compute", "POST", {logicRid: rid, leftVersionId: pushed.newVersionId, rightVersionId: pushed.newVersionId});
	expect(diff.diff.functionChanges).toEqual([]);
	const proposal = await call(`/logic/${rid}/proposals/create`, "POST", {
		proposalDetails: {
			name: "Merge logic",
			description: "",
			sourceSandbox: branch.sandbox.id,
			targetSandbox: main,
		},
	});
	expect(proposal.proposal.proposalRid).toContain("logic-proposal");
	expect(
		(await call(`/logic/${rid}/proposals/${proposal.proposal.id}/check-status`))
			.checks.checks[0].deployable.status.type,
	).toBe("success");
	expect((await call(`/logic/proposal/${proposal.proposal.proposalRid}`)).logicRid).toBe(rid);
	expect(
		(await call(`/logic/proposals/getMany`, "POST", {
			proposalIds: [proposal.proposal.id],
		})).proposals,
	).toHaveLength(1);
	await call(`/logic/${rid}/sandboxes/archive`, "POST", {
		sandboxesToArchive: [branch.sandbox.id],
	});
	expect(
		(await call(`/logic/${rid}/sandboxes/get/all`)).sandboxes.find(
			(sandbox: { id: string }) => sandbox.id === branch.sandbox.id,
		).archived,
	).toBe(true);
});

test("natural language converter routes are enabled and deterministic", async () => {
	const providerId = crypto.randomUUID();
	const now = new Date().toISOString();
	await saveProvider({
		id: providerId,
		name: "Eddie test",
		type: "echo",
		baseUrl: "echo://local",
		apiKey: null,
		keyHint: null,
		models: ["nlc"],
		createdAt: now,
		updatedAt: now,
	});
	try {
		const enablement = await call("/natural-language-converter/aip-enabled", "POST", {});
		expect(enablement.aipEnabled).toBe(true);
		expect(enablement.enabledFeatures).toContain("proposalDescription");
	} finally {
		await removeProvider(providerId);
	}
	expect(
		(await call("/natural-language-converter/proposal-description", "PUT", {
			userProposal: "Change",
		})).proposalDescription,
	).toContain("Change");
	expect((await call("/natural-language-converter/predict", "POST", {})).predictions).toEqual([]);
	expect((await call("/natural-language-converter/generate-pipeline-v2", "POST", {})).pipeline.transforms).toEqual([]);
});

test("diff reviewed changes and markings return real empty shapes", async () => {
	const saved = await call("/diff-tests/proposal/set-reviewed-changes", "POST", {
		proposalRid: "ri.eddie.main.proposal.test",
		reviewedChanges: { transforms: ["t1"] },
	});
	expect(saved.reviewedChanges).toEqual({ transforms: ["t1"] });
	expect(
		(
			await call(
				"/pipelines-v2/markings/ri.eddie.main.pipeline.test/markings-propagation",
				"POST",
			)
		).markings,
	).toEqual({});
});

test("logic check returns an output contract for every transform", async () => {
	const transform = {
		id: "t1",
		transformId: "inlineStringFormat",
		arguments: {
			content: {
				type: "composite",
				composite: {
					type: "list",
					list: {
						elements: [
							{
								type: "computableLiteral",
								computableLiteral: {
									type: "literal",
									literal: { type: "string", string: { value: "x" } },
								},
							},
						],
					},
				},
			},
		},
	};
	const result = await call("/logic/checks/check", "POST", {
		function: {
			definition: { id: "demo", arguments: {} },
			implementation: {
				transforms: [transform],
				outputs: {
					type: "single",
					single: {
						instantiatedTransformId: "t1",
						outputParameterId: "output",
					},
				},
			},
		},
	});
	const success = result.result.success;
	expect(
		success.transforms.t1.contracts.output.structural.literal.type.types,
	).toHaveLength(1);
});

const makePipeline = async (name: string) => {
	const created = await call(
		"/pipelines-v2/create-with-initial-display",
		"POST",
		{ createRequest: { name, parentFolder: "project" } },
	);
	const rid = created.pipeline.rid as string;
	const mainId = created.initialSandbox.id as string;
	const branch = await call(`/pipelines-v2/${rid}/sandboxes/create-v3`, "POST", {
		name: "feature",
		fromSandbox: mainId,
	});
	const push = (sandboxId: string, snapshot: Record<string, unknown>) =>
		call(`/pipelines-v2/${rid}/sandboxes/${sandboxId}/push`, "POST", {
			snapshot,
			message: "push",
		});
	return { rid, mainId, branchId: branch.sandbox.id as string, push };
};

const snapshotOf = async (rid: string, versionId: string) =>
	(await call(`/pipelines-v2/${rid}/versions/${versionId}`)).snapshot;

test("rebase-v2 merges main's changes under the branch's changes", async () => {
	const { rid, mainId, branchId, push } = await makePipeline("Rebase merge");
	const base = (await call(`/pipelines-v2/${rid}/sandboxes/get`, "POST")).sandboxes;
	const baseVersion = base.find((x: { id: string }) => x.id === mainId).version;
	await push(branchId, {
		transforms: [{ id: "b", type: "select", input: "x", columns: ["a"] }],
	});
	const main = await push(mainId, {
		transforms: [{ id: "m", type: "select", input: "x", columns: ["b"] }],
	});
	const branchHead = (await call(`/pipelines-v2/${rid}/sandboxes/get`, "POST"))
		.sandboxes.find((x: { id: string }) => x.id === branchId).version;
	const rebased = await call(
		`/pipelines-v2/${rid}/sandboxes/${branchId}/rebase-v2`,
		"POST",
		{
			currentVersionId: branchHead,
			versionIdToRebaseOn: main.newVersionId,
			message: "Rebase",
		},
	);
	expect(rebased.newVersion.parentId).toBe(main.newVersionId);
	const snapshot = await snapshotOf(rid, rebased.newVersion.id);
	expect(
		snapshot.transforms.map((t: { id: string }) => t.id).sort(),
	).toEqual(["b", "m"]);
	expect(baseVersion).toBeDefined();
	const again = await call(
		`/pipelines-v2/${rid}/sandboxes/${branchId}/rebase-v2`,
		"POST",
		{ versionIdToRebaseOn: main.newVersionId },
	);
	expect(again.errorName).toBe("PipelineBuilder:NothingToRebase");
	const stale = await call(
		`/pipelines-v2/${rid}/sandboxes/${branchId}/rebase-v2`,
		"POST",
		{ currentVersionId: branchHead, versionIdToRebaseOn: main.newVersionId },
	);
	expect(stale.errorName).toBe("PipelineBuilder:SandboxEditConflict");
});

test("rebase-v2 reports conflicting edits and accepts a resolution", async () => {
	const { rid, mainId, branchId, push } = await makePipeline("Rebase conflict");
	await push(mainId, {
		transforms: [{ id: "t", type: "select", input: "x", columns: ["a"] }],
	});
	const forked = await call(`/pipelines-v2/${rid}/sandboxes/create-v3`, "POST", {
		name: "forked",
		fromSandbox: mainId,
	});
	const forkId = forked.sandbox.id;
	await push(forkId, {
		transforms: [{ id: "t", type: "select", input: "x", columns: ["fork"] }],
	});
	const main = await push(mainId, {
		transforms: [{ id: "t", type: "select", input: "x", columns: ["main"] }],
	});
	const conflict = await call(
		`/pipelines-v2/${rid}/sandboxes/${forkId}/rebase-v2`,
		"POST",
		{ versionIdToRebaseOn: main.newVersionId },
	);
	expect(conflict.errorName).toBe("Default:Conflict");
	expect(conflict.parameters.conflicts.length).toBeGreaterThan(0);
	const resolved = await call(
		`/pipelines-v2/${rid}/sandboxes/${forkId}/rebase-v2`,
		"POST",
		{
			versionIdToRebaseOn: main.newVersionId,
			rebaseResult: {
				snapshot: {
					transforms: [
						{ id: "t", type: "select", input: "x", columns: ["fork", "main"] },
					],
				},
			},
		},
	);
	expect(resolved.newVersion.parentId).toBe(main.newVersionId);
	const snapshot = await snapshotOf(rid, resolved.newVersion.id);
	expect(snapshot.transforms[0].columns).toEqual(["fork", "main"]);
	expect(branchId).toBeDefined();
});

test("fast-forward and hard-reset check the current version", async () => {
	const { rid, mainId, branchId, push } = await makePipeline("Ff reset");
	const first = await push(mainId, { transforms: [] });
	const second = await push(mainId, {
		transforms: [{ id: "a", type: "select", input: "x", columns: ["a"] }],
	});
	const listed = async (id: string) =>
		(await call(`/pipelines-v2/${rid}/sandboxes/get`, "POST")).sandboxes.find(
			(x: { id: string }) => x.id === id,
		).version;
	const stale = await call(
		`/pipelines-v2/${rid}/sandboxes/${mainId}/hard-reset`,
		"POST",
		{ currentVersionId: first.newVersionId, versionIdToResetTo: first.newVersionId },
	);
	expect(stale.errorName).toBe("PipelineBuilder:SandboxEditConflict");
	const reset = await call(
		`/pipelines-v2/${rid}/sandboxes/${mainId}/hard-reset`,
		"POST",
		{
			currentVersionId: second.newVersionId,
			versionIdToResetTo: first.newVersionId,
		},
	);
	expect(reset.newVersionId).toBe(first.newVersionId);
	expect(await listed(mainId)).toBe(first.newVersionId);
	const unknown = await call(
		`/pipelines-v2/${rid}/sandboxes/${mainId}/hard-reset`,
		"POST",
		{ versionIdToResetTo: "missing" },
	);
	expect(unknown.errorName).toBe("Default:NotFound");
	const forwarded = await call(
		`/pipelines-v2/${rid}/sandboxes/${mainId}/fast-forward`,
		"POST",
		{
			currentVersionId: first.newVersionId,
			versionIdToFastForwardTo: second.newVersionId,
		},
	);
	expect(forwarded.newVersionId).toBe(second.newVersionId);
	const diverged = await call(
		`/pipelines-v2/${rid}/sandboxes/${branchId}/fast-forward`,
		"POST",
		{ versionIdToFastForwardTo: first.newVersionId },
	);
	expect(diverged.errorName).toBe("Default:Conflict");
});

test("proposal merge combines both sides and refuses conflicts and stale versions", async () => {
	const { rid, mainId, branchId, push } = await makePipeline("Merge combine");
	await push(branchId, {
		transforms: [{ id: "b", type: "select", input: "x", columns: ["a"] }],
	});
	await push(mainId, {
		transforms: [{ id: "m", type: "select", input: "x", columns: ["b"] }],
	});
	const details = {
		name: "Merge feature",
		description: "",
		sourceSandbox: branchId,
		targetSandbox: mainId,
	};
	const { proposal } = await call(`/pipelines-v2/${rid}/proposals/create`, "POST", {
		proposalDetails: details,
	});
	const stale = await call(
		`/pipelines-v2/${rid}/proposals/${proposal.id}/merge-v2`,
		"POST",
		{ oldVersion: "old" },
	);
	expect(stale.errorName).toBe("Default:Conflict");
	const merged = await call(
		`/pipelines-v2/${rid}/proposals/${proposal.id}/merge-v2`,
		"POST",
		{ oldVersion: proposal.version },
	);
	expect(merged.proposal.status.type).toBe("merged");
	const snapshot = await snapshotOf(rid, merged.versionId);
	expect(
		snapshot.transforms.map((t: { id: string }) => t.id).sort(),
	).toEqual(["b", "m"]);
	const closed = await call(
		`/pipelines-v2/${rid}/proposals/${proposal.id}/merge-v2`,
		"POST",
	);
	expect(closed.errorName).toBe("Default:Conflict");

	const second = await makePipeline("Merge conflict");
	await second.push(second.mainId, {
		transforms: [{ id: "t", type: "select", input: "x", columns: ["a"] }],
	});
	const forked = await call(
		`/pipelines-v2/${second.rid}/sandboxes/create-v3`,
		"POST",
		{ name: "forked", fromSandbox: second.mainId },
	);
	await second.push(forked.sandbox.id, {
		transforms: [{ id: "t", type: "select", input: "x", columns: ["fork"] }],
	});
	await second.push(second.mainId, {
		transforms: [{ id: "t", type: "select", input: "x", columns: ["main"] }],
	});
	const conflicting = await call(
		`/pipelines-v2/${second.rid}/proposals/create`,
		"POST",
		{
			proposalDetails: {
				...details,
				sourceSandbox: forked.sandbox.id,
				targetSandbox: second.mainId,
			},
		},
	);
	const blocked = await call(
		`/pipelines-v2/${second.rid}/proposals/${conflicting.proposal.id}/merge-v2`,
		"POST",
	);
	expect(blocked.errorName).toBe("Default:Conflict");
	const still = await call(
		`/pipelines-v2/${second.rid}/proposals/${conflicting.proposal.id}`,
	);
	expect(still.proposal.status.type).toBe("open");
});

const literal = (value: string) => ({
	type: "primitive",
	primitive: {
		type: "computableLiteral",
		computableLiteral: {
			type: "literal",
			literal: { type: "string", string: { value } },
		},
	},
});

test("builder validation reports known, unknown and dangling transforms", async () => {
	const validate = (transforms: unknown[], targets: unknown[] = []) =>
		call("/instantiated-transforms/check-buildable-compacted", "POST", {
			pipeline: { transforms, targets },
		});
	const ok = await validate(
		[{ id: "a", transformId: "literalIdentity", arguments: { literal: literal("x") } }],
		[{ id: "target-1" }],
	);
	expect(ok.result.type).toBe("success");
	expect(ok.result.success.transforms.a.contracts.output.structural.type).toBe(
		"literal",
	);
	expect(ok.result.success.targets["target-1"]).toEqual({ warnings: [] });
	const bad = await validate([
		{ id: "a", transformId: "literalIdentity", arguments: {} },
		{ id: "b", transformId: "doesNotExist", arguments: {} },
		{
			id: "c",
			transformId: "literalIdentity",
			arguments: {
				literal: { type: "transformOutput", transformOutput: { id: "zzz", parameterId: "output" } },
			},
		},
	]);
	expect(bad.result.type).toBe("error");
	const entries = bad.result.error.transforms;
	expect(entries.a.error.errors[0].type).toBe("generic");
	expect(entries.b.error.errors[0]).toEqual({
		type: "transformNotFound",
		transformNotFound: { transformId: "doesNotExist" },
	});
	expect(entries.c.error.errors[0].type).toBe("transformOutputDoesNotExist");
	const linked = await validate([
		{ id: "a", transformId: "literalIdentity", arguments: { literal: literal("x") } },
		{
			id: "c",
			transformId: "literalIdentity",
			arguments: {
				literal: { type: "transformOutput", transformOutput: { id: "a", parameterId: "output" } },
			},
		},
	]);
	expect(linked.result.type).toBe("success");
});

test("builder diffs compare stored versions and snapshots", async () => {
	const created = await call("/pipelines-v2/create", "POST", { name: "Diff pipeline" });
	const rid = created.pipeline.rid;
	const sandboxId = created.initialSandbox.id;
	const base = created.initialVersion.id;
	const first = await call(`/pipelines-v2/${rid}/sandboxes/${sandboxId}/push`, "POST", {
		message: "one",
		snapshot: {
			transforms: [
				{ id: "a", transformId: "literalIdentity", arguments: { literal: literal("x") } },
				{ id: "gone", transformId: "literalIdentity", arguments: {} },
			],
			targets: [],
			arguments: {},
		},
		display: { textNodes: [{ id: "note" }] },
	});
	const second = await call(`/pipelines-v2/${rid}/sandboxes/${sandboxId}/push`, "POST", {
		message: "two",
		snapshot: {
			transforms: [
				{ id: "a", transformId: "literalIdentity", arguments: { literal: literal("y") } },
				{ id: "new", transformId: "literalIdentity", arguments: {} },
			],
			targets: [{ id: "t" }],
			arguments: { limit: 1 },
		},
		display: { textNodes: [] },
	});
	const fresh = await call("/diff-tests/compute", "POST", {
		pipelineRid: rid,
		leftVersionId: base,
		rightVersionId: first.newVersionId,
	});
	expect(
		fresh.diff.instantiatedTransformChanges.map((c: { type: string }) => c.type),
	).toEqual(["transformAdded", "transformAdded"]);
	expect(fresh.displayDiff.type).toBe("modified");
	expect(fresh.displayDiff.modified.textNodeChanges[0].type).toBe("textNodeAdded");
	const diff = await call("/diff-tests/compute", "POST", {
		pipelineRid: rid,
		leftVersionId: first.newVersionId,
		rightVersionId: second.newVersionId,
	});
	const byId = Object.fromEntries(
		diff.diff.instantiatedTransformChanges.map(
			(c: Record<string, { instantiatedTransformId: string }>) => {
				const kind = Object.keys(c).find((key) => key !== "type") as string;
				return [c[kind].instantiatedTransformId, c.type];
			},
		),
	);
	expect(byId).toEqual({
		new: "transformAdded",
		gone: "transformDeleted",
		a: "transformModified",
	});
	expect(diff.diff.targetChanges[0].type).toBe("targetAdded");
	expect(diff.diff.pipelineArgumentChanges[0].type).toBe("argumentAdded");
	expect(diff.displayDiff.modified.textNodeChanges[0].type).toBe("textNodeDeleted");
	const snapshots = await call("/diff-tests/compute-for-snapshots", "POST", {
		left: { snapshot: { transforms: [] } },
		right: { snapshot: { transforms: [{ id: "q", transformId: "literalIdentity", arguments: {} }] } },
	});
	expect(snapshots.diff.instantiatedTransformChanges).toHaveLength(1);
	const inputs = await call("/diff-tests/compute-for-versions", "PUT", {
		left: { display: { datasets: [] } },
		right: {
			display: { datasets: [{ rid: "ri.foundry.main.dataset.orders" }] },
		},
	});
	expect(inputs.displayDiff.modified.datasetInputChanges).toEqual([
		"ri.foundry.main.dataset.orders",
	]);
	const same = await call("/diff-tests/compute", "POST", {
		pipelineRid: rid,
		leftVersionId: second.newVersionId,
		rightVersionId: second.newVersionId,
	});
	expect(same.diff.instantiatedTransformChanges).toEqual([]);
	expect(same.displayDiff.type).toBe("none");
});

test("initial display creation stores the supplied graph", async () => {
	const display = {
		datasets: [{ rid: "ri.foundry.main.dataset.orders", colors: {} }],
		transforms: [],
		textNodes: [{ id: "note" }],
	};
	const created = await call("/pipelines-v2/create-with-initial-display", "POST", {
		createRequest: { name: "Seeded pipeline" },
		initialDisplay: {
			message: "Initial",
			initialDisplay: display,
			initialBackendSettings: { configuration: { sourceRid: "src" } },
		},
	});
	const loaded = await call("/pipelines-v2/get-sandboxes-with-snapshots", "POST", {
		requests: [{ pipelineRid: created.pipeline.rid, sandboxId: created.initialSandbox.id }],
	});
	const [entry] = loaded.sandboxes;
	expect(entry.display.datasets).toEqual(display.datasets);
	expect(entry.display.textNodes).toEqual(display.textNodes);
	expect(entry.display.clusters).toEqual([]);
	expect(entry.snapshot.backendSettings).toEqual({ configuration: { sourceRid: "src" } });
	expect(created.initialVersion.message).toBe("Initial");
});

test("deploy dialogs get real responses", async () => {
	const created = await call(
		"/pipelines-v2/create-with-initial-display",
		"POST",
		{ createRequest: { name: "Deploy dialogs", parentFolder: "project" } },
	);
	const rid = created.pipeline.rid;
	const sandboxId = created.initialSandbox.id;
	const base = `/deployment/${rid}/sandboxes/${sandboxId}`;
	const check = await call(`${base}/check-deployable`, "POST", {
		currentVersionId: created.initialVersion.id,
		acknowledgements: [],
	});
	expect(check.type).toBe("deployable");
	expect(check.deployable.targetBuildConstraints.targetsRequiredToBuild).toEqual(
		[],
	);
	expect(check.deployable.sandboxDeployWarnings).toEqual([]);
	const pushed = await call(
		`/pipelines-v2/${rid}/sandboxes/${sandboxId}/push`,
		"POST",
		{
			message: "add output",
			snapshot: {
				transforms: [],
				targets: [
					{
						id: "out",
						source: {
							type: "dataset",
							dataset: { rid: "ri.foundry.main.dataset.orders" },
						},
						target: {
							type: "dataset",
							dataset: { columns: [], relativePathToCreateAt: "Orders copy" },
						},
					},
				],
			},
		},
	);
	const deployed = await call(`${base}/deploy-v2`, "POST", {
		currentVersionId: pushed.newVersionId,
		acknowledgements: [],
	});
	expect(deployed).toEqual({
		versionId: pushed.newVersionId,
		result: { type: "succeeded", succeeded: {} },
	});
	const { pipelineDeployments } = await import("./eddie");
	const { resources } = await import("../lib/store");
	const [deployment] = pipelineDeployments(rid);
	expect(deployment.versionId).toBe(pushed.newVersionId);
	expect(deployment.builds).toHaveLength(1);
	expect(deployment.builds[0].buildRid).toStartWith("ri.foundry.main.build.");
	expect(deployment.builds[0].status).toBe("SUCCEEDED");
	const output = resources.find((r) => r.rid === deployment.builds[0].datasetRid);
	expect(output?.name).toBe("Orders copy");
	expect(output?.parent).toBe("project");
	const statuses = await call(
		`${base}/version/${pushed.newVersionId}/targets/status`,
		"POST",
		{},
	);
	expect(statuses.statuses.out.dataset.type).toBe("deployed");
	await call(`${base}/deploy-v2`, "POST", {
		currentVersionId: pushed.newVersionId,
		acknowledgements: [],
	});
	expect(pipelineDeployments(rid)[0].builds[0].datasetRid).toBe(
		deployment.builds[0].datasetRid,
	);
	const information = await call(`/pipelines-v2/${rid}/all-information`);
	expect(information.availableBackendSettings.defaultComputeProfile).toBe(
		"fossantir-default",
	);
	expect(information.availableBackendSettings.computeProfiles).toHaveLength(1);
	const exported = await call(
		`/pipeline-export/${rid}/sandboxes/export`,
		"POST",
		{ sandboxId, versionId: "v", exportConfig: { type: "streaming" } },
	);
	expect(exported.type).toBe("failure");
	expect(exported.failure.type).toBe("exportTypeNotSupported");
	expect(
		await call(`/marketplace/check-publishable-to-marketplace/${rid}/${sandboxId}`, "PUT", {}),
	).toEqual({ type: "publishable", publishable: {} });
	const repositoryRid = "ri.stemma.main.repository.export-test";
	resources.push({
		rid: repositoryRid,
		name: "export repo",
		type: "repository",
		parent: "project",
		createdBy: "test",
		createdAt: new Date().toISOString(),
		updatedAt: new Date().toISOString(),
	} as (typeof resources)[number]);
	const authored = await call(
		`/pipeline-export/${rid}/sandboxes/export`,
		"POST",
		{
			sandboxId,
			versionId: pushed.newVersionId,
			exportConfig: {
				type: "authoring",
				authoring: {
					target: {
						type: "existingRepository",
						existingRepository: { repositoryRid, branch: "master" },
					},
				},
			},
		},
	);
	expect(authored).toEqual({
		type: "success",
		success: { type: "authoring", authoring: { repositoryRid, branch: "master" } },
	});
	const { filesAt } = await import("../lib/code-repo");
	const file = filesAt(repositoryRid, "master").get(
		"src/main/resources/pipelines/Deploy-dialogs.json",
	);
	expect(JSON.parse(file ?? "{}").snapshot.targets[0].id).toBe("out");
});

test("marketplace validation settings persist per pipeline", async () => {
	const created = await call(
		"/pipelines-v2/create-with-initial-display",
		"POST",
		{ createRequest: { name: "Marketplace", parentFolder: "project" } },
	);
	const rid = created.pipeline.rid;
	const before = await call(`/pipelines-v2/${rid}/all-information`);
	const saved = await call(`/pipelines-v2/${rid}/settings`, "POST", {
		currentVersion: before.settings.version,
		newSettings: {
			...before.settings.settings,
			marketplaceLinterMode: "CLOUD",
		},
	});
	const after = await call(`/pipelines-v2/${rid}/all-information`);
	expect(after.settings.version).toBe(saved.newVersion);
	expect(after.settings.settings.marketplaceLinterMode).toBe("CLOUD");
	const other = await call("/pipelines-v2/create-with-initial-display", "POST", {
		createRequest: { name: "Other", parentFolder: "project" },
	});
	const otherInfo = await call(
		`/pipelines-v2/${other.pipeline.rid}/all-information`,
	);
	expect(otherInfo.settings.settings.marketplaceLinterMode).toBeUndefined();
});

test("pipeline work states are written to the kv store and cleared by push", async () => {
	const created = await call(
		"/pipelines-v2/create-with-initial-display",
		"POST",
		{ createRequest: { name: "Autosave kv", parentFolder: "project" } },
	);
	const rid = created.pipeline.rid;
	const sandboxId = created.initialSandbox.id;
	const key = `${rid}/${sandboxId}`;
	const workState = { display: { datasets: [{ rid: "dataset" }] } };
	const saved = await call(`/work-state/${rid}/${sandboxId}`, "POST", {
		workState,
	});
	await Bun.sleep(200);
	const stored = await kvGet<Record<string, { workState: unknown; stateVersion: string }>>(
		"eddie",
		"pipeline-work-states",
	);
	expect(stored?.[key]?.workState).toEqual(workState);
	expect(stored?.[key]?.stateVersion).toBe(saved.stateVersion);
	await call(`/pipelines-v2/${rid}/sandboxes/${sandboxId}/push`, "POST", {
		display: workState.display,
	});
	await Bun.sleep(200);
	const cleared = await kvGet<Record<string, unknown>>(
		"eddie",
		"pipeline-work-states",
	);
	expect(cleared?.[key]).toBeUndefined();
});

test("logic global branches get an isolated sandbox that merges back into main", async () => {
	const created = await call("/logic/create", "POST", { name: "Branch isolation" });
	const rid = created.logic.rid;
	const main = created.initialSandbox.id;
	const branch = await createGlobalBranch({
		name: `isolation ${crypto.randomUUID().slice(0, 8)}`,
		description: "",
		namespaceRid: "ri.compass.main.folder.home",
		ontologyRid: "ri.ontology.main.ontology.fossantir",
		createdBy: "test",
	});
	const opened = await call(`/logic/${rid}/sandboxes/${branch.rid}/latest`);
	expect(opened.sandbox.id).toBe(branch.rid);
	expect(opened.sandbox.globalBranchRid).toBe(branch.rid);
	expect(opened.sandbox.backingBranch).toBe(branch.name);
	const snapshot = { functions: [{ definition: { id: "on-branch" } }] };
	await call(`/logic/${rid}/sandboxes/${branch.rid}/push`, "POST", {
		snapshot,
		message: "branch edit",
	});
	expect((await call(`/logic/${rid}/sandboxes/${branch.rid}/latest`)).logic).toEqual(snapshot);
	expect((await call(`/logic/${rid}/sandboxes/${main}/latest`)).logic).toEqual({
		functions: [],
	});
	const all = await call(`/logic/${rid}/sandboxes/get/all`);
	expect(all.sandboxes.map((item: { id: string }) => item.id)).toEqual([main, branch.rid]);
	await call(`/logic/${rid}/sandboxes/merge`, "POST", {
		sourceSandbox: branch.rid,
		targetSandbox: main,
		message: "merge branch",
	});
	expect((await call(`/logic/${rid}/sandboxes/${main}/latest`)).logic).toEqual(snapshot);
});
