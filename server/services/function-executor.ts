import { runFunction } from "../lib/function-runtime";
import { liveDeployment, transform } from "./foundry-ml-live";
import { currentUser } from "../lib/current-user";
import { persistentMap } from "../lib/persistent-state";
import { json, type Service } from "../router";
import { executeLogic, type Value } from "./_logic-execution";
import { executeSqlQuery } from "./foundry-sql-server";
import { findLogicFunction } from "./eddie";
import {
	getFunctionRecord,
	getFunctionSource,
	getFunctionSpec,
} from "./function-registry";
import { registerFunctionProcess } from "./orchestrator";

const prefix = "/function-executor/api";

type ExecutionResult =
	| { type: "success"; success: { returnValue: unknown } }
	| { type: "failed"; failed: Record<string, unknown> };

type Execution = {
	id: string;
	functionRid: string;
	version: string;
	parameters: unknown;
	createdBy?: string;
	processExecutionId: string;
	status: "RUNNING" | "SUCCEEDED" | "FAILED" | "CANCELLED";
	result?: ExecutionResult;
	startedAt: string;
	finishedAt?: string;
};

const { map: executions, save } = await persistentMap<string, Execution>(
	"function-executor",
	"executions",
);

const isConjureValue = (value: unknown): value is Record<string, unknown> => {
	if (!value || typeof value !== "object" || Array.isArray(value)) return false;
	const rec = value as Record<string, unknown>;
	return typeof rec.type === "string" && rec.type in rec;
};

const unwrapValue = (value: unknown): unknown => {
	if (!isConjureValue(value)) return value;
	const variant = value[value.type as string];
	switch (value.type) {
		case "string":
		case "integer":
		case "double":
		case "boolean":
		case "long":
		case "float":
			if (
				variant &&
				typeof variant === "object" &&
				"value" in (variant as Record<string, unknown>)
			)
				return (variant as { value: unknown }).value;
			return variant;
		case "null":
			return null;
		case "optional": {
			const opt = variant as { value?: unknown } | undefined;
			return opt?.value !== undefined ? unwrapValue(opt.value) : null;
		}
		case "list": {
			const list = variant as
				| { values?: unknown[]; elements?: unknown[] }
				| undefined;
			const items = list?.values ?? list?.elements ?? [];
			return Array.isArray(items) ? items.map(unwrapValue) : [];
		}
		case "literal":
			return unwrapValue(variant);
		default:
			return variant;
	}
};

const toLogicValue = (value: unknown): Value => {
	if (isConjureValue(value)) {
		if (
			value.type === "literal" ||
			value.type === "computableLiteral" ||
			value.type === "primitive" ||
			value.type === "composite" ||
			value.type === "reference" ||
			value.type === "transformOutput" ||
			value.type === "model"
		)
			return value as Value;
		const raw = unwrapValue(value);
		return {
			type: "string",
			string: { value: raw === null || raw === undefined ? "" : String(raw) },
		};
	}
	return {
		type: "string",
		string: {
			value: value === null || value === undefined ? "" : String(value),
		},
	};
};

const fromLogicOutput = (
	returnValue: { type?: string; literal?: Value } | undefined,
	conjureFormatted: boolean,
): unknown => {
	const lit = returnValue?.literal;
	if (!lit) return conjureFormatted ? { type: "null", null: {} } : null;
	if (lit.type === "string") {
		const str = lit.string?.value ?? "";
		return conjureFormatted ? { type: "string", string: str } : str;
	}
	return lit;
};

const extractNumbers = (value: unknown): number[] | null => {
	const raw = unwrapValue(value);
	if (typeof raw === "number") return Number.isFinite(raw) ? [raw] : null;
	if (Array.isArray(raw)) {
		const out: number[] = [];
		for (const item of raw) {
			const nested = extractNumbers(item);
			if (!nested) return null;
			out.push(...nested);
		}
		return out;
	}
	return null;
};

const executeExternal = (
	name: string,
	version: string,
	parameters: Record<string, unknown>,
	untyped: boolean,
): ExecutionResult => {
	const usesConjureValues =
		!untyped && Object.values(parameters).some(isConjureValue);
	if (name === "sum") {
		let total = 0;
		let discountRate = 0;
		for (const [key, val] of Object.entries(parameters)) {
			const nums = extractNumbers(val);
			if (!nums) {
				return {
					type: "failed",
					failed: {
						type: "invalidInputs",
						invalidInputs: [{ parameterId: key }],
					},
				};
			}
			if (key === "discountRate" && version !== "1.0.0") {
				discountRate = nums[0] ?? 0;
			} else {
				total += nums.reduce((a, b) => a + b, 0);
			}
		}
		const result =
			discountRate !== 0
				? Math.round(total * (1 - discountRate) * 1e6) / 1e6
				: total;
		return {
			type: "success",
			success: {
				returnValue: usesConjureValues
					? Number.isInteger(result)
						? { type: "integer", integer: result }
						: { type: "double", double: result }
					: result,
			},
		};
	}
	return {
		type: "success",
		success: { returnValue: parameters },
	};
};

const toConjureResult = (value: unknown, output: unknown) => {
	const kind = (output as { type?: string } | undefined)?.type;
	if (typeof value === "number")
		return kind === "integer" || (!kind && Number.isInteger(value))
			? { type: "integer", integer: value }
			: { type: "double", double: value };
	if (typeof value === "string") return { type: "string", string: value };
	if (typeof value === "boolean") return { type: "boolean", boolean: value };
	return value;
};

const executeSource = async (
	functionRid: string,
	version: string,
	spec: NonNullable<ReturnType<typeof getFunctionSpec>>,
	parameters: Record<string, unknown>,
	untyped: boolean,
): Promise<{ status: number; body: Record<string, unknown> } | undefined> => {
	const stored = getFunctionSource(functionRid, version);
	if (!stored) return undefined;
	if (stored.sqlQuery) {
		try {
			const result = await executeSqlQuery(stored.sqlQuery);
			return { status: 200, body: { executionResult: { type: "success", success: { returnValue: result } } } };
		} catch (error) {
			return { status: 200, body: { executionResult: { type: "failed", failed: { type: "runtimeError", runtimeError: { message: String(error) } } } } };
		}
	}
	const usesConjureValues =
		!untyped && Object.values(parameters).some(isConjureValue);
	const input = Object.fromEntries(
		Object.entries(parameters).map(([key, value]) => [key, unwrapValue(value)]),
	);
	const result = await runFunction({
		source: stored.source,
		language: stored.language,
		entry: stored.entry,
		signature: {
			inputs: (spec.inputs ?? []) as { name: string; required?: boolean; dataType?: unknown }[],
			output: stored.output,
		},
		input,
	});
	const logs = result.logs.length ? { logs: result.logs } : {};
	if (result.ok)
		return {
			status: 200,
			body: {
				executionResult: {
					type: "success",
					success: {
						returnValue: usesConjureValues
							? toConjureResult(result.value, stored.output)
							: result.value,
					},
				},
				...logs,
			},
		};
	const failed =
		result.error.type === "invalidInputs"
			? {
					type: "invalidInputs",
					invalidInputs: (result.error.invalidInputs ?? []).map(
						(parameterId) => ({ parameterId }),
					),
				}
			: {
					type: "runtimeError",
					runtimeError: {
						message: result.error.message,
						parameters: {
							errorType: result.error.type,
							...(result.error.name ? { errorName: result.error.name } : {}),
						},
						stacktrace: result.error.stacktrace ?? "",
						logs: result.logs,
					},
				};
	return {
		status: 200,
		body: { executionResult: { type: "failed", failed }, ...logs },
	};
};

const executeFunctionVersion = async (
	functionRid: string,
	version: string,
	rawParameters: unknown,
	untyped: boolean,
): Promise<{ status: number; body: Record<string, unknown> }> => {
	const parameters = (rawParameters ?? {}) as Record<string, unknown>;
	if (functionRid === "smoke") {
		return {
			status: 200,
			body: {
				executionResult: {
					type: "success",
					success: { returnValue: parameters },
				},
			},
		};
	}

	const spec = getFunctionSpec(functionRid, version);
	if (!spec) {
		return {
			status: 404,
			body: {
				errorCode: "NOT_FOUND",
				errorName: "FunctionExecutor:FunctionNotFound",
				errorInstanceId: crypto.randomUUID(),
				parameters: { functionRid, version },
			},
		};
	}

	if (spec.locator.type === "logic") {
		const logicLoc = spec.locator.logic as
			| {
					id?: { logicRid?: string; logicFunctionId?: string };
					version?: string;
			  }
			| undefined;
		const logicRid = logicLoc?.id?.logicRid ?? "";
		const logicFunctionId = logicLoc?.id?.logicFunctionId ?? "";
		const fn = findLogicFunction(logicRid, logicFunctionId, logicLoc?.version);
		if (!fn) {
			return {
				status: 200,
				body: {
					executionResult: {
						type: "failed",
						failed: {
							type: "runtimeError",
							runtimeError: {
								message: `Logic function ${logicFunctionId} not found in ${logicRid}`,
								parameters: { logicRid, logicFunctionId },
								stacktrace: "",
							},
						},
					},
				},
			};
		}

		const argDefs = (fn.definition.arguments ?? {}) as Record<
			string,
			{ apiName?: string; isOptional?: boolean }
		>;
		const inputs: Record<string, Value> = {};
		const invalidInputs: { parameterId: string }[] = [];
		for (const [paramId, def] of Object.entries(argDefs)) {
			const apiName = def?.apiName || paramId;
			const provided =
				paramId in parameters
					? parameters[paramId]
					: apiName in parameters
						? parameters[apiName]
						: undefined;
			if (provided === undefined) {
				if (!def?.isOptional) invalidInputs.push({ parameterId: apiName });
				continue;
			}
			inputs[paramId] = toLogicValue(provided);
		}
		for (const [key, val] of Object.entries(parameters)) {
			if (!(key in inputs)) inputs[key] = toLogicValue(val);
		}

		if (invalidInputs.length > 0) {
			return {
				status: 200,
				body: {
					executionResult: {
						type: "failed",
						failed: { type: "invalidInputs", invalidInputs },
					},
				},
			};
		}

		const usesConjureValues =
			!untyped && Object.values(parameters).some(isConjureValue);
		const logicResult = await executeLogic(fn, inputs);
		if (logicResult.type === "success") {
			return {
				status: 200,
				body: {
					executionResult: {
						type: "success",
						success: {
							returnValue: fromLogicOutput(
								logicResult.success.returnValue,
								usesConjureValues,
							),
						},
					},
				},
			};
		}
		return {
			status: 200,
			body: {
				executionResult: {
					type: "failed",
					failed: {
						type: "runtimeError",
						runtimeError: {
							message: "Logic function execution failed",
							parameters: logicResult.notExecutable ?? {},
							stacktrace: "",
						},
					},
				},
			},
		};
	}

	if (spec.locator.type === "liveDeployment") {
		const rid = (spec.locator.liveDeployment as { rid: string }).rid;
		const deployment = liveDeployment(rid);
		if (!deployment) return { status: 404, body: { errorCode: "NOT_FOUND", errorName: "Default:NotFound", parameters: { rid } } };
		const input = parameters.input ?? parameters;
		const response = await transform(deployment, { input });
		if (!response.ok) return { status: response.status, body: await response.json() };
		return { status: 200, body: { executionResult: { type: "success", success: { returnValue: (await response.json()).output } } } };
	}
	if (spec.locator.type === "source") {
		const sourced = await executeSource(
			functionRid,
			version,
			spec,
			parameters,
			untyped,
		);
		if (sourced) return sourced;
	}

	const externalName =
		(spec.locator.external as { name?: string } | undefined)?.name ??
		(functionRid.includes("sum") ? "sum" : "echo");
	return {
		status: 200,
		body: {
			executionResult: executeExternal(
				externalName,
				version,
				parameters,
				untyped,
			),
		},
	};
};

const ownExecution = (id: string) => {
	const e = executions.get(id);
	const user = currentUser();
	return user.isAdmin || e?.createdBy === user.id ? e : undefined;
};

const completeExecution = async (e: Execution) => {
	if (e.status !== "RUNNING") return;
	const out = await executeFunctionVersion(
		e.functionRid,
		e.version,
		e.parameters,
		false,
	);
	if (e.status !== "RUNNING") return;
	const execRes = out.body.executionResult as ExecutionResult | undefined;
	e.result = execRes;
	e.status = execRes?.type === "failed" ? "FAILED" : "SUCCEEDED";
	e.finishedAt = new Date().toISOString();
	save();
};

const cancelExecution = (e: Execution) => {
	if (e.status !== "RUNNING") return;
	e.status = "CANCELLED";
	e.result = {
		type: "failed",
		failed: { type: "userCanceled", userCanceled: {} },
	};
	e.finishedAt = new Date().toISOString();
	save();
};

const asyncResultV1 = (e: Execution) =>
	e.status === "SUCCEEDED"
		? {
				type: "succeeded",
				succeeded: {
					executionId: e.id,
					result: e.result?.type === "success" ? e.result.success : e.result,
				},
			}
		: e.status === "FAILED"
			? {
					type: "failed",
					failed: {
						executionId: e.id,
						result: e.result?.type === "failed" ? e.result.failed : e.result,
					},
				}
			: e.status === "CANCELLED"
				? {
						type: "cancelled",
						cancelled: {
							executionId: e.id,
							result: { type: "userCanceled", userCanceled: {} },
						},
					}
				: { type: "running", running: { executionId: e.id } };

const asyncResultV2 = (e: Execution) =>
	e.status === "SUCCEEDED"
		? {
				type: "succeeded",
				succeeded: {
					result: e.result?.type === "success" ? e.result.success : e.result,
					debugOutput: null,
				},
			}
		: e.status === "FAILED" || e.status === "CANCELLED"
			? {
					type: "failed",
					failed: {
						result:
							e.result?.type === "failed"
								? e.result.failed
								: { type: "userCanceled", userCanceled: {} },
						debugOutput: null,
					},
				}
			: null;

type ParsedSemver = {
	major: number;
	minor: number;
	patch: number;
	prerelease: string;
	raw: string;
};

const parseSemver = (version: string): ParsedSemver | null => {
	const match = version
		.trim()
		.replace(/^v/, "")
		.match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/);
	if (!match) return null;
	return {
		major: Number(match[1]),
		minor: Number(match[2]),
		patch: Number(match[3]),
		prerelease: match[4] ?? "",
		raw: version,
	};
};

const compareSemverDesc = (a: string, b: string): number => {
	const pa = parseSemver(a);
	const pb = parseSemver(b);
	if (!pa && !pb) return b.localeCompare(a);
	if (!pa) return 1;
	if (!pb) return -1;
	if (pa.major !== pb.major) return pb.major - pa.major;
	if (pa.minor !== pb.minor) return pb.minor - pa.minor;
	if (pa.patch !== pb.patch) return pb.patch - pa.patch;
	if (!pa.prerelease && pb.prerelease) return -1;
	if (pa.prerelease && !pb.prerelease) return 1;
	return pb.prerelease.localeCompare(pa.prerelease);
};

const matchesSemverExpr = (version: string, expr: string): boolean => {
	const trimmed = expr.trim();
	if (!trimmed || trimmed === "*" || trimmed === "latest") return true;
	if (version === trimmed) return true;
	const pv = parseSemver(version);
	if (!pv) return false;
	if (trimmed.startsWith("^")) {
		const base = parseSemver(trimmed.slice(1));
		if (!base) return false;
		if (pv.prerelease && !base.prerelease) return false;
		if (pv.major !== base.major) return false;
		if (base.major === 0 && pv.minor !== base.minor) return false;
		if (pv.minor < base.minor) return false;
		if (pv.minor === base.minor && pv.patch < base.patch) return false;
		return true;
	}
	if (trimmed.startsWith("~")) {
		const base = parseSemver(trimmed.slice(1));
		if (!base) return false;
		if (pv.prerelease && !base.prerelease) return false;
		return (
			pv.major === base.major &&
			pv.minor === base.minor &&
			pv.patch >= base.patch
		);
	}
	if (trimmed.startsWith(">=")) {
		const base = parseSemver(trimmed.slice(2));
		if (!base) return false;
		if (pv.prerelease && !base.prerelease) return false;
		return compareSemverDesc(version, base.raw) <= 0;
	}
	const exact = parseSemver(trimmed);
	if (exact) {
		return (
			pv.major === exact.major &&
			pv.minor === exact.minor &&
			pv.patch === exact.patch &&
			pv.prerelease === exact.prerelease
		);
	}
	return false;
};

const resolveSemverRange = (
	rangeInput: unknown,
	defaultCandidates: string[],
	allCandidates: string[],
): string | null => {
	const sortedDefault = [...defaultCandidates].sort(compareSemverDesc);
	const sortedAll = [...allCandidates].sort(compareSemverDesc);
	if (!rangeInput || typeof rangeInput === "object") {
		const obj = (rangeInput ?? {}) as Record<string, unknown>;
		if (obj.type === "latestPublished" || "latestPublished" in obj) {
			return sortedDefault[0] ?? null;
		}
		if (obj.type === "specificVersion" || typeof obj.specificVersion === "string") {
			const specVer = String(obj.specificVersion ?? "");
			const match = sortedAll.find((v) => matchesSemverExpr(v, specVer));
			return match ?? null;
		}
		if (Object.keys(obj).length === 0) {
			return sortedDefault[0] ?? null;
		}
		return null;
	}
	if (typeof rangeInput === "string") {
		const pool = rangeInput.includes("-") ? sortedAll : sortedDefault;
		const match =
			pool.find((v) => matchesSemverExpr(v, rangeInput)) ??
			sortedAll.find((v) => matchesSemverExpr(v, rangeInput));
		return match ?? null;
	}
	return null;
};

const svc: Service = {
	name: "function-executor",
	prefix,
	handle: async ({ path, method, body }) => {
		const rest = path.slice(prefix.length);
		if (method !== "POST") return undefined;

		const exec = rest.match(
			/^(?:\/v2)?\/functions\/([^/]+)\/versions\/([^/]+)\/(execute|executeUntyped|executeBatch|executeBatchInputs|executeBatchInputsUntyped|executeAsync)$/,
		);
		if (exec) {
			const functionRid = decodeURIComponent(exec[1]);
			const version = decodeURIComponent(exec[2]);
			const action = exec[3];
			const req = (await body()) ?? {};
			const untyped = action.endsWith("Untyped");

			if (
				action === "executeBatch" ||
				action === "executeBatchInputs" ||
				action === "executeBatchInputsUntyped"
			) {
				const inputs: unknown[] =
					req.batchParameters ?? req.batchInputs ?? req.inputs ?? [];
				if (!Array.isArray(inputs))
					return json({ errorCode: "INVALID_ARGUMENT", errorName: "FunctionExecutor:InvalidBatchInputs" }, { status: 400 });
				const results: { returnValue: unknown }[] = [];
				for (const item of inputs) {
					const params =
						item &&
						typeof item === "object" &&
						"parameters" in (item as Record<string, unknown>) &&
						!isConjureValue((item as Record<string, unknown>).parameters)
							? (item as { parameters: unknown }).parameters
							: item;
					const out = await executeFunctionVersion(
						functionRid,
						version,
						params,
						untyped,
					);
					if (out.status !== 200) return json(out.body, { status: out.status });
					const execRes = out.body.executionResult as ExecutionResult;
					if (execRes.type === "failed") {
						return json({
							executionResult: {
								type: "batchFailed",
								batchFailed: { result: execRes.failed },
							},
						});
					}
					results.push({ returnValue: execRes.success.returnValue });
				}
				return json({
					executionResult: { type: "success", success: { results } },
				});
			}

			if (action === "executeAsync") {
				if (functionRid !== "smoke" && !getFunctionSpec(functionRid, version)) {
					return json(
						{
							errorCode: "NOT_FOUND",
							errorName: "FunctionExecutor:FunctionNotFound",
							errorInstanceId: crypto.randomUUID(),
							parameters: { functionRid, version },
						},
						{ status: 404 },
					);
				}
				const id = crypto.randomUUID();
				const processExecutionId = `ri.agent-engine..session.${crypto.randomUUID()}`;
				const now = new Date().toISOString();
				const e: Execution = {
					id,
					functionRid,
					version,
					parameters: req.parameters,
					createdBy: currentUser().id,
					processExecutionId,
					status: "RUNNING",
					startedAt: now,
				};
				executions.set(id, e);
				save();
				if (rest.startsWith("/v2/")) {
					registerFunctionProcess(processExecutionId, {
						settle: async () => {
							await completeExecution(e);
							if (e.status === "SUCCEEDED")
								return {
									outcome: "completed",
									data:
										e.result?.type === "success"
											? e.result.success.returnValue
											: null,
								};
							if (e.status === "FAILED")
								return {
									outcome: "failed",
									data: e.result?.type === "failed" ? e.result.failed : null,
								};
							return undefined;
						},
						cancel: () => cancelExecution(e),
					});
					return json({
						type: "accepted",
						accepted: {
							executionId: id,
							orchestrator: { executionId: processExecutionId },
							metadata: { traceContext: {} },
						},
					});
				}
				return json({ executionId: id, asyncExecutionId: id });
			}

			const out = await executeFunctionVersion(
				functionRid,
				version,
				req.parameters,
				untyped,
			);
			return json(out.body, { status: out.status });
		}

		if (rest === "/executeAsync/result" || rest === "/v2/executeAsync/result") {
			const req = (await body()) ?? {};
			const id = req.executionId ?? req.asyncExecutionId ?? req.id;
			const e = ownExecution(id);
			if (!e)
				return json(
					{
						errorCode: "NOT_FOUND",
						errorName: "FunctionExecutor:ExecutionNotFound",
						errorInstanceId: crypto.randomUUID(),
						parameters: { executionId: id },
					},
					{ status: 404 },
				);
			if (e.status === "RUNNING") await completeExecution(e);
			const isV2 = rest.startsWith("/v2/");
			return json({
				executionResult: asyncResultV1(e),
				result: isV2 ? asyncResultV2(e) : asyncResultV1(e),
				status: e.status,
			});
		}

		if (rest === "/executeAsync/cancel" || rest === "/v2/executeAsync/cancel") {
			const req = (await body()) ?? {};
			const id = req.executionId ?? req.asyncExecutionId ?? req.id;
			const e = ownExecution(id);
			if (!e)
				return json(
					{
						errorCode: "NOT_FOUND",
						errorName: "FunctionExecutor:ExecutionNotFound",
						errorInstanceId: crypto.randomUUID(),
						parameters: { executionId: id },
					},
					{ status: 404 },
				);
			cancelExecution(e);
			return json({
				executionId: e.id,
				status: e.status,
				cancelled: e.status === "CANCELLED",
			});
		}

		if (rest === "/executeAsync/completion") {
			const req = (await body()) ?? {};
			const e = ownExecution(req.executionId ?? req.asyncExecutionId);
			if (!e)
				return json({ errorCode: "NOT_FOUND", errorName: "FunctionExecutor:ExecutionNotFound" }, { status: 404 });
			if (e.status !== "CANCELLED") {
				const reported = req.executionResult as ExecutionResult | undefined;
				e.result = reported ?? e.result;
				e.status = reported?.type === "failed" ? "FAILED" : "SUCCEEDED";
				e.finishedAt = new Date().toISOString();
				await save();
			}
			return json({});
		}

		const range = rest.match(/^\/functions\/([^/]+)\/resolveVersionRange$/);
		if (range) {
			const functionRid = decodeURIComponent(range[1]);
			const record = getFunctionRecord(functionRid);
			if (!record) {
				return json(
					{
						errorCode: "NOT_FOUND",
						errorName: "FunctionExecutor:FunctionNotFound",
						errorInstanceId: crypto.randomUUID(),
						parameters: { functionRid },
					},
					{ status: 404 },
				);
			}
			const req = (await body()) ?? {};
			const branch = typeof req.branch === "string" ? req.branch : undefined;
			const rangeInput =
				req.range ?? req.versionRange ?? req.version ?? req;
			const published = record.specs.map((s) => s.version);
			const pending = (record.pendingSpecs ?? []).map((s) => s.version);
			const allCandidates = [...published, ...pending];
			const defaultCandidates =
				branch && branch !== "master" && branch !== "main"
					? allCandidates
					: published.length > 0
						? published
						: allCandidates;

			const resolved = resolveSemverRange(
				rangeInput,
				defaultCandidates,
				allCandidates,
			);
			if (!resolved) {
				return json(
					{
						errorCode: "NOT_FOUND",
						errorName: "FunctionExecutor:VersionNotFound",
						errorInstanceId: crypto.randomUUID(),
						parameters: { functionRid, range: rangeInput },
					},
					{ status: 404 },
				);
			}
			return json({ version: resolved });
		}

		const runtimeMatch = rest.match(
			/^\/functions\/([^/]+)\/versions\/([^/]+)\/runtime\/executeFunctionRequest$/,
		);
		if (runtimeMatch) {
			const functionRid = decodeURIComponent(runtimeMatch[1]);
			const version = decodeURIComponent(runtimeMatch[2]);
			const record = getFunctionRecord(functionRid);
			const spec = getFunctionSpec(functionRid, version);
			if (!record || !spec) {
				return json(
					{
						errorCode: "NOT_FOUND",
						errorName: "FunctionExecutor:FunctionNotFound",
						errorInstanceId: crypto.randomUUID(),
						parameters: { functionRid, version },
					},
					{ status: 404 },
				);
			}
			const req = (await body()) ?? {};
			if (spec.locator.type === "logic") {
				return json({
					runtime: {
						type: "logic",
						logic: {
							...(spec.locator.logic as Record<string, unknown>),
							parameters: req.parameters ?? {},
						},
					},
				});
			}
			const extId = (record.externalId ?? {}) as Record<string, unknown>;
			if (extId.type === "python" || spec.locator.type === "python") {
				return json({
					runtime: {
						type: "python",
						python: {
							functionRid,
							version,
							locator: spec.locator,
							parameters: req.parameters ?? {},
						},
					},
				});
			}
			const repoRid =
				(
					extId.stemmaTypeScriptOsdk as
						| { repositoryRid?: string }
						| undefined
				)?.repositoryRid ?? null;
			return json({
				runtime: {
					type: "typescript",
					typescript: {
						functionRid,
						version,
						repositoryRid: repoRid,
						locator: spec.locator,
						parameters: req.parameters ?? {},
					},
				},
			});
		}

		return undefined;
	},
};

export default svc;
