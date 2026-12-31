import { expect, test } from "bun:test";
import { byRid } from "../lib/store";
import evals from "../services/foundry-evals";
import registry from "../services/function-registry";

const send = async (
	service: { handle: (ctx: never) => Promise<Response | undefined> },
	prefix: string,
	path: string,
	method: string,
	payload?: unknown,
) => {
	const url = new URL(`http://localhost${prefix}${path}`);
	const response = await service.handle({
		path: url.pathname,
		url,
		method,
		req: new Request(url, { method }),
		body: async () => payload ?? {},
	} as never);
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};
const reg = (path: string, method: string, payload?: unknown) =>
	send(registry, "/function-registry/api", path, method, payload);
const ev = (path: string, method: string, payload?: unknown) =>
	send(evals, "/foundry-evals/api", path, method, payload);

test("published logic functions resolve by identifier and validate api names", async () => {
	const { publishLogicFunction } = await import(
		"../services/function-registry"
	);
	const published = publishLogicFunction({
		logicRid: "ri.eddie.main.logic.reg",
		logicFunctionId: "fn",
		logicVersion: "v1",
		displayName: "Reg",
		apiName: "regFn",
		inputs: [{ name: "a", required: true }],
	});
	if ("error" in published) throw new Error(published.error);
	const rid = published.functionRid;
	const found = await (
		await reg("/functions/identifiers", "POST", {
			externalId: {
				type: "logic",
				logic: { logicRid: "ri.eddie.main.logic.reg", logicFunctionId: "fn" },
			},
		})
	).json();
	expect(found.function.rid).toBe(rid);
	const verdict = async (apiName: string, logicFunctionId = "fn") =>
		(
			await (
				await reg("/functions/batch/apiName/validate", "POST", {
					requests: [
						{
							apiName,
							apiNameLocator: {
								externalId: {
									logic: {
										logicRid: "ri.eddie.main.logic.reg",
										logicFunctionId,
									},
								},
							},
						},
					],
				})
			).json()
		).responses[0].result;
	expect(await verdict("regFn")).toEqual(
		expect.objectContaining({ type: "valid" }),
	);
	expect(JSON.stringify(await verdict("Bad-Name"))).toContain("malformed");
	expect(JSON.stringify(await verdict("regFn", "other"))).toContain(
		"collision",
	);
	const duplicate = publishLogicFunction({
		logicRid: "ri.eddie.main.logic.reg",
		logicFunctionId: "fn",
		logicVersion: "v2",
		displayName: "Reg",
		versionToPublish: "1.0.0",
	});
	expect(duplicate).toEqual({ error: "version" });
	await reg(`/functions/${rid}/metadata/visibility`, "PUT", {
		visiblity: { type: "hidden" },
	});
	const metadata = await (
		await reg(`/functions/${rid}/metadata`, "GET")
	).json();
	expect(metadata.metadata.visibility.type).toBe("hidden");
	const usage = await (await reg(`/functions/${rid}/usageHistory`, "GET")).json();
	expect(usage.usageHistory.functionVersionUsage).toEqual({});
	expect((await reg(`/functions/${rid}`, "DELETE")).status).toBe(200);
	const gone = await (
		await reg("/functions/identifiers", "POST", {
			externalId: {
				type: "logic",
				logic: { logicRid: "ri.eddie.main.logic.reg", logicFunctionId: "fn" },
			},
		})
	).json();
	expect(gone).toEqual({});
});

test("evaluation suites are served with an execution backend and a resource", async () => {
	const target = {
		locator: {
			logic: { rid: "ri.eddie.main.logic.x", functionId: "f" },
			type: "logic",
		},
	};
	const created = await (
		await ev("/evals/config/create", "PUT", {
			name: "Suite",
			description: "d",
			evaluationSuite: {
				testCases: { testCaseDefinitions: [] },
				executionTargets: [target],
				evaluators: [],
			},
		})
	).json();
	const rid = created.success.rid;
	expect(byRid(rid)?.name).toBe("Suite");
	const fetched = await (
		await ev("/evals/config/v2/get", "PUT", { requests: [{ rid }] })
	).json();
	const suite = fetched.evaluationSuites[rid];
	expect(suite.rid).toBe(rid);
	expect(suite.evaluationSuite.executionBackend.type).toBe("evals");
	expect(suite.evaluationSuite.executionTargets).toHaveLength(1);
	const history = await (
		await ev(`/evals/execute/v3/${rid}/history`, "PUT", { pageSize: 20 })
	).json();
	expect(history.executionsPage).toEqual([]);
});
