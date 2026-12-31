import { expect, test } from "bun:test";
import eddie from "../services/eddie";
import executor from "../services/function-executor";
import registry from "../services/function-registry";
import { manifest } from "../lib/persisted-queries";
import { resolveQuery } from "../services/graphql-gateway";
import orchestrator from "../services/orchestrator";

const rid = "ri.function-registry.main.function.sum-order-amounts";
const call = async (path: string, payload?: unknown) => {
	const url = new URL(`http://localhost/function-registry/api${path}`);
	const method = payload === undefined ? "GET" : "POST";
	const response = await registry.handle({
		path: url.pathname,
		url,
		method,
		req: new Request(url, { method }),
		body: async () => payload,
	});
	expect(response).toBeDefined();
	if (!response) throw new Error("Registry did not handle the request");
	return response;
};

const execCall = async (path: string, payload?: unknown) => {
	const url = new URL(`http://localhost/function-executor/api${path}`);
	const response = await executor.handle({
		path: url.pathname,
		url,
		method: "POST",
		req: new Request(url, { method: "POST" }),
		body: async () => payload,
	});
	expect(response).toBeDefined();
	if (!response) throw new Error("Executor did not handle the request");
	return response;
};

const eddieCall = async (path: string, payload?: unknown) => {
	const url = new URL(`http://localhost/eddie/api${path}`);
	const response = await eddie.handle({
		path: url.pathname,
		url,
		method: "POST",
		req: new Request(url, { method: "POST" }),
		body: async () => payload,
	});
	expect(response).toBeDefined();
	if (!response) throw new Error("Eddie did not handle the request");
	return response;
};

test("the detail screen can load metadata and every published spec", async () => {
	const metadata = await (await call(`/functions/${rid}/metadata`)).json();
	expect(metadata.metadata.visibility).toEqual({
		type: "visible",
		visible: {},
	});
	const versions = await (
		await call(`/functions/${rid}/versions`, { pageSize: 100 })
	).json();
	const pending = await (
		await call(`/functions/pending/${rid}/versions`, {})
	).json();
	expect(pending.versions).toEqual(["1.2.0-rc1"]);
	const entries = versions.versions.map((version: string) => ({
		functionRid: rid,
		version,
	}));
	const unified = await (
		await call("/functions/unified/specs/batch", { entries })
	).json();
	expect(unified.entries).toHaveLength(2);
	for (const entry of unified.entries) {
		expect(entry.result.type).toBe("published");
		const spec = entry.result.published.spec;
		expect(spec.rid).toBe(rid);
		expect(spec.version).toBe(entry.version);
		expect(spec.locator.type).toBe("typeScriptOsdk");
		expect(
			spec.locator.typeScriptOsdk.artifact.image.image.apis[0].apiType.type,
		).toBe("orchestratorApi");
		const direct = await (
			await call(`/functions/${rid}/specs/${entry.version}`)
		).json();
		expect(direct.spec).toEqual(spec);
	}
});

test("pagination returns all versions without repeating a page", async () => {
	const first = await (
		await call(`/functions/${rid}/versions`, { pageSize: 1 })
	).json();
	expect(first.versions).toEqual(["1.1.0"]);
	expect(first.pageToken).toBe("1");
	const second = await (
		await call(`/functions/${rid}/versions`, {
			pageSize: 1,
			pageToken: first.pageToken,
		})
	).json();
	expect(second.versions).toEqual(["1.0.0"]);
	expect(second.pageToken).toBeUndefined();
	expect(
		(await call(`/functions/${rid}/versions`, { pageToken: "invalid" })).status,
	).toBe(400);
});

test("unknown functions and versions return errors instead of fabricated specs", async () => {
	expect((await call("/functions/missing/metadata")).status).toBe(404);
	expect((await call(`/functions/${rid}/specs/9.0.0`)).status).toBe(404);
	const batchResponse = await (
		await call("/functions/unified/specs/batch", {
			entries: [{ functionRid: rid, version: "9.0.0" }],
		})
	).json();
	expect(batchResponse.entries[0].result.type).toBe("notFound");
	expect(
		await (
			await call("/functions/unified/specs/batch", { entries: [] })
		).json(),
	).toEqual({ entries: [] });
});

test("execute and executeUntyped run published logic and external functions", async () => {
	const sumRes = await (
		await execCall(`/functions/${rid}/versions/1.1.0/execute`, {
			parameters: {
				amounts: {
					type: "list",
					list: {
						values: [
							{ type: "double", double: 100 },
							{ type: "double", double: 50 },
						],
					},
				},
				discountRate: { type: "double", double: 0.1 },
			},
		})
	).json();
	expect(sumRes.executionResult).toEqual({
		type: "success",
		success: { returnValue: { type: "integer", integer: 135 } },
	});

	const untypedRes = await (
		await execCall(`/functions/${rid}/versions/1.0.0/executeUntyped`, {
			parameters: { a: 10, b: 25 },
		})
	).json();
	expect(untypedRes.executionResult).toEqual({
		type: "success",
		success: { returnValue: 35 },
	});

	const invalidRes = await (
		await execCall(`/functions/${rid}/versions/1.1.0/execute`, {
			parameters: { amounts: { type: "string", string: "not-a-number" } },
		})
	).json();
	expect(invalidRes.executionResult).toEqual({
		type: "failed",
		failed: {
			type: "invalidInputs",
			invalidInputs: [{ parameterId: "amounts" }],
		},
	});

	const created = await (
		await eddieCall("/logic/create", { name: "Order Greeting" })
	).json();
	const logicRid = created.logic.rid;
	const sandboxId = created.initialSandbox.id;

	const pushed = await (
		await eddieCall(`/logic/${logicRid}/sandboxes/${sandboxId}/push`, {
			message: "Add greeting function",
			snapshot: {
				functions: [
					{
						definition: {
							id: "greet-fn",
							displayName: "Greet Customer",
							arguments: {
								customerParam: { apiName: "customerName", isOptional: false },
							},
						},
						implementation: {
							transforms: [
								{
									id: "msg",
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
																literal: {
																	type: "string",
																	string: { value: "Hello, " },
																},
															},
														},
														{
															type: "reference",
															reference: { parameterId: "customerParam" },
														},
														{
															type: "computableLiteral",
															computableLiteral: {
																type: "literal",
																literal: {
																	type: "string",
																	string: { value: "!" },
																},
															},
														},
													],
												},
											},
										},
									},
								},
							],
							outputs: {
								type: "single",
								single: {
									instantiatedTransformId: "msg",
									outputParameterId: "output",
								},
							},
						},
					},
				],
			},
		})
	).json();

	const published = await (
		await eddieCall(`/logic/publish/${logicRid}`, {
			currentVersionId: pushed.newVersionId,
			versionToPublish: "1.0.0",
			apiNameMappings: { "greet-fn": "greetCustomer" },
		})
	).json();
	const logicFnRid = published.success.publishedFunctions[0].functionRid;

	const logicTyped = await (
		await execCall(`/functions/${logicFnRid}/versions/1.0.0/execute`, {
			parameters: {
				customerName: { type: "string", string: "Ada" },
			},
		})
	).json();
	expect(logicTyped.executionResult).toEqual({
		type: "success",
		success: { returnValue: { type: "string", string: "Hello, Ada!" } },
	});

	const logicUntyped = await (
		await execCall(`/functions/${logicFnRid}/versions/1.0.0/executeUntyped`, {
			parameters: { customerName: "Grace" },
		})
	).json();
	expect(logicUntyped.executionResult).toEqual({
		type: "success",
		success: { returnValue: "Hello, Grace!" },
	});

	const logicMissingInput = await (
		await execCall(`/functions/${logicFnRid}/versions/1.0.0/execute`, {
			parameters: {},
		})
	).json();
	expect(logicMissingInput.executionResult).toEqual({
		type: "failed",
		failed: {
			type: "invalidInputs",
			invalidInputs: [{ parameterId: "customerName" }],
		},
	});

	const batchRes = await (
		await execCall(`/functions/${logicFnRid}/versions/1.0.0/executeBatch`, {
			batchParameters: [
				{ customerName: { type: "string", string: "Alice" } },
				{ customerName: { type: "string", string: "Bob" } },
			],
		})
	).json();
	expect(batchRes.executionResult).toEqual({
		type: "success",
		success: {
			results: [
				{ returnValue: { type: "string", string: "Hello, Alice!" } },
				{ returnValue: { type: "string", string: "Hello, Bob!" } },
			],
		},
	});

	expect(
		(await execCall("/functions/missing/versions/1.0.0/execute", {})).status,
	).toBe(404);
});

test("executeAsync and v2/executeAsync track running executions, results, and cancellation", async () => {
	const v2Start = await (
		await execCall(`/v2/functions/${rid}/versions/1.1.0/executeAsync`, {
			parameters: {
				amounts: {
					type: "list",
					list: {
						values: [
							{ type: "integer", integer: 40 },
							{ type: "integer", integer: 60 },
						],
					},
				},
			},
		})
	).json();
	expect(v2Start.type).toBe("accepted");
	const v2ExecId = v2Start.accepted.executionId;
	expect(
		v2Start.accepted.orchestrator.executionId.startsWith(
			"ri.agent-engine..session.",
		),
	).toBe(true);

	const v2Result = await (
		await execCall("/v2/executeAsync/result", {
			executionId: v2ExecId,
			timeout: 10,
		})
	).json();
	expect(v2Result.status).toBe("SUCCEEDED");
	expect(v2Result.result).toEqual({
		type: "succeeded",
		succeeded: {
			result: { returnValue: { type: "integer", integer: 100 } },
			debugOutput: null,
		},
	});

	const toCancel = await (
		await execCall(`/v2/functions/${rid}/versions/1.1.0/executeAsync`, {
			parameters: { a: { type: "integer", integer: 10 } },
		})
	).json();
	const cancelId = toCancel.accepted.executionId;
	const cancelRes = await (
		await execCall("/v2/executeAsync/cancel", { executionId: cancelId })
	).json();
	expect(cancelRes).toEqual({
		executionId: cancelId,
		status: "CANCELLED",
		cancelled: true,
	});

	const canceledV2Result = await (
		await execCall("/v2/executeAsync/result", { executionId: cancelId })
	).json();
	expect(canceledV2Result.status).toBe("CANCELLED");
	expect(canceledV2Result.result).toEqual({
		type: "failed",
		failed: {
			result: { type: "userCanceled", userCanceled: {} },
			debugOutput: null,
		},
	});

	const v1Start = await (
		await execCall(`/functions/${rid}/versions/1.0.0/executeAsync`, {
			parameters: { a: 5, b: 15 },
		})
	).json();
	const v1CancelRes = await (
		await execCall("/executeAsync/cancel", {
			executionId: v1Start.executionId,
		})
	).json();
	expect(v1CancelRes.cancelled).toBe(true);
	const v1Result = await (
		await execCall("/executeAsync/result", {
			executionId: v1Start.executionId,
		})
	).json();
	expect(v1Result.executionResult.type).toBe("cancelled");

	expect(
		(await execCall("/v2/executeAsync/cancel", { executionId: "missing" }))
			.status,
	).toBe(404);
});

test("resolveVersionRange resolves latestPublished, specificVersion, and semver expressions", async () => {
	const latest = await (
		await execCall(`/functions/${rid}/resolveVersionRange`, {
			type: "latestPublished",
			latestPublished: {},
		})
	).json();
	expect(latest).toEqual({ version: "1.1.0" });

	const specific = await (
		await execCall(`/functions/${rid}/resolveVersionRange`, {
			type: "specificVersion",
			specificVersion: "1.0.0",
		})
	).json();
	expect(specific).toEqual({ version: "1.0.0" });

	const caret = await (
		await execCall(`/functions/${rid}/resolveVersionRange`, {
			versionRange: "^1.0.0",
		})
	).json();
	expect(caret).toEqual({ version: "1.1.0" });

	const tilde = await (
		await execCall(`/functions/${rid}/resolveVersionRange`, {
			versionRange: "~1.0.0",
		})
	).json();
	expect(tilde).toEqual({ version: "1.0.0" });

	const branchLatest = await (
		await execCall(`/functions/${rid}/resolveVersionRange`, {
			range: { type: "latestPublished", latestPublished: {} },
			branch: "feature/test",
		})
	).json();
	expect(branchLatest).toEqual({ version: "1.2.0-rc1" });

	expect(
		(
			await execCall(`/functions/${rid}/resolveVersionRange`, {
				type: "specificVersion",
				specificVersion: "9.9.9",
			})
		).status,
	).toBe(404);
	expect(
		(await execCall("/functions/missing/resolveVersionRange", {})).status,
	).toBe(404);
});

test("runtime/executeFunctionRequest resolves runtime descriptor from function spec", async () => {
	const tsRuntime = await (
		await execCall(
			`/functions/${rid}/versions/1.1.0/runtime/executeFunctionRequest`,
			{ parameters: { a: 1 } },
		)
	).json();
	expect(tsRuntime.runtime.type).toBe("typescript");
	expect(tsRuntime.runtime.typescript.repositoryRid).toBe(
		"ri.stemma.main.repository.demo-transforms",
	);
	expect(tsRuntime.runtime.typescript.version).toBe("1.1.0");

	const { publishLogicFunction } = await import(
		"../services/function-registry"
	);
	const published = publishLogicFunction({
		logicRid: "ri.eddie.main.logic.runtime-test",
		logicFunctionId: "fn-runtime",
		logicVersion: "v1",
		displayName: "Runtime Logic",
		versionToPublish: "1.0.0",
	});
	if ("error" in published) throw new Error(published.error);

	const logicRuntime = await (
		await execCall(
			`/functions/${published.functionRid}/versions/1.0.0/runtime/executeFunctionRequest`,
			{ parameters: { input: "hello" } },
		)
	).json();
	expect(logicRuntime.runtime.type).toBe("logic");
	expect(logicRuntime.runtime.logic.id.logicRid).toBe(
		"ri.eddie.main.logic.runtime-test",
	);

	expect(
		(
			await execCall(
				`/functions/${rid}/versions/9.9.9/runtime/executeFunctionRequest`,
				{},
			)
		).status,
	).toBe(404);
});

test("durable v2 executions are observable and cancellable through the orchestrator", async () => {
	const { setFunctionProcessDelay } = await import("../services/orchestrator");
	setFunctionProcessDelay(0);
	const orch = async (path: string, value: unknown, method = "PUT") => {
		const url = new URL(`http://localhost/orchestrator/api${path}`);
		const response = await orchestrator.handle({
			req: new Request(url, { method }),
			url,
			path: url.pathname,
			method,
			body: async () => value,
		});
		if (!response) throw new Error(`Unhandled ${path}`);
		return response.json();
	};
	const start = async (parameters: unknown) =>
		(
			await (
				await execCall(`/v2/functions/${rid}/versions/1.1.0/executeAsync`, {
					parameters,
				})
			).json()
		).accepted.orchestrator.executionId as string;

	const id = await start({ amounts: [2, 3], discountRate: 0 });
	const state = await orch("/execution/state", {
		processExecutionId: id,
		consistencyKey: { sequenceNumber: 0, processExecutionId: id },
	});
	expect(state.upToDate.state.phase.type).toBe("completed");
	const events = await orch("/execution/events", {
		processExecutionId: id,
		afterSequence: 0,
		limit: 1000,
	});
	const types = events.upToDate.events.map(
		(item: { event: { type: string } }) => item.event.type,
	);
	expect(types).toEqual([
		"processStarted",
		"invocationStarted",
		"invocationCompleted",
		"processCompleted",
	]);
	expect(events.upToDate.events[0].eventTime).toBeString();
	expect(events.upToDate.events[3].event.processCompleted.data).toBe(5);

	setFunctionProcessDelay(60_000);
	const slow = await start({ amounts: [1] });
	const running = await orch("/execution/state", {
		processExecutionId: slow,
		consistencyKey: { sequenceNumber: 0, processExecutionId: slow },
	});
	expect(running.upToDate.state.phase.type).toBe("running");
	await orch(`/execution/${slow}/cancel`, {});
	const cancelled = await orch("/execution/state", {
		processExecutionId: slow,
		consistencyKey: { sequenceNumber: 0, processExecutionId: slow },
	});
	expect(cancelled.upToDate.state.phase.type).toBe("cancelled");
	const cancelEvents = await orch("/execution/events", {
		processExecutionId: slow,
		afterSequence: 0,
		limit: 1000,
	});
	expect(
		cancelEvents.upToDate.events.map(
			(item: { event: { type: string } }) => item.event.type,
		),
	).toContain("invocationCancelled");
	setFunctionProcessDelay(1000);
});

const functionsSearchQuery = `query FunctionsSearchQuery($filter: FunctionSearchFilterV2!, $branchIdentifier: GlobalBranchIdentifierInput!, $globalBranchRid: RID, $pageSize: Int!, $pageToken: String) {
  defaultOrGlobalBranch(identifier: $branchIdentifier) @optional {
    _id
    functions(filter: $filter, pageSize: $pageSize, pageToken: $pageToken) {
      totalNumberOfResults
      nextPageToken
      values {
        rid
        displayName
        apiName
        status
        ontologyBindings { rid _id }
        branch(rid: $globalBranchRid) {
          versionRangeV2(versionRange: "*") {
            latestStable: maximumVersion(alwaysIncludePrerelease: false) { version _id }
            latestVersion: maximumVersion(alwaysIncludePrerelease: true) { version _id }
            _id
          }
          _id
        }
        _id
      }
    }
  }
}`;

test("graphql gateway serves function search, version ranges and typed inputs", () => {
	const searchVariables = (term: string) => ({
		filter: { clauses: [{ stringField: term, type: "AND" }] },
		branchIdentifier: { type: "default" },
		globalBranchRid: null,
		pageSize: 20,
	});
	const search = resolveQuery(functionsSearchQuery, searchVariables("sum")) as any;
	const page = search.defaultOrGlobalBranch.functions;
	expect(page.totalNumberOfResults).toBe(1);
	expect(page.values[0].rid).toBe(rid);
	expect(page.values[0].displayName).toBe("Sum order amounts");
	expect(page.values[0].branch.versionRangeV2.latestStable.version).toBe("1.1.0");
	expect(page.values[0].branch.versionRangeV2.latestVersion.version).toBe("1.2.0-rc1");

	const none = resolveQuery(functionsSearchQuery, searchVariables("zzz-none")) as any;
	expect(none.defaultOrGlobalBranch.functions.totalNumberOfResults).toBe(0);

	const preview = resolveQuery(manifest.FunctionPreviewPaneVersionQuery, {
		functionRid: rid,
		version: "1.1.0",
	}) as any;
	const version = preview.function.branch.versionRangeV2.maximumVersion;
	expect(version.version).toBe("1.1.0");
	expect(version.inputs.map((input: any) => input.name)).toEqual(["amounts", "discountRate"]);
	expect(version.inputs[0].required).toBe(true);
	expect(version.inputs[0].type.__typename).toBe("FunctionDataType_List");
	expect(version.inputs[0].rawType.type).toBe("list");
	expect(version.inputs[1].required).toBe(false);

	const versions = resolveQuery(
		`query FunctionVersionsListQuery($functionRid: RID!, $globalBranchRid: RID, $pageToken: String) {
  function(rid: $functionRid) {
    branch(rid: $globalBranchRid) {
      versionRangeV2(versionRange: "*") {
        versions(pageSize: 100, pageToken: $pageToken, sort: DESC, alwaysIncludePrerelease: true) {
          values { version _id }
          nextPageToken
        }
        _id
      }
      _id
    }
    _id
  }
}`,
		{ functionRid: rid },
	) as any;
	expect(
		versions.function.branch.versionRangeV2.versions.values.map((v: any) => v.version),
	).toEqual(["1.2.0-rc1", "1.1.0", "1.0.0"]);
});
