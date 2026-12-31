import { kvGet, kvSet } from "../db";
import { currentUser } from "../lib/current-user";
import { assertAccess } from "../lib/access";
import { invalidArgument, resourceNotFound } from "../lib/conjure";
import { json, type Ctx, type Service } from "../router";
import { executeLogic, type LogicFunction, type Value } from "./_logic-execution";
import { addExecution, saveExecutions } from "./_logic-execution-store";
import { findLogicFunction } from "./eddie";

type StoredResult = { userId: string; executionResult: unknown; nodeResults: Record<string, unknown> };

export const handleLogicExecution = async (ctx: Ctx, rest: string) => {
 const resultMatch = /^\/execute-async\/([^/]+)\/node\/([^/]+)\/result$/.exec(rest);
 if (ctx.method === "GET" && resultMatch) {
  const executionId = decodeURIComponent(resultMatch[1]);
  const stored = await kvGet<StoredResult>("logic-async-executions", executionId);
  if (!stored || stored.userId !== currentUser().id) return resourceNotFound("LogicExecutor:ExecutionNotFound");
  const nodeId = decodeURIComponent(resultMatch[2]);
  const result = Object.hasOwn(stored.nodeResults, nodeId) ? stored.nodeResults[nodeId] : undefined;
  return result === undefined ? resourceNotFound("Default:NotFound", { executionId, nodeId }) : json({executionId, result});
 }
 if (ctx.method !== "POST" || !["/execute", "/execute-async", "/execute-synchronous"].includes(rest)) return undefined;
 const request = (await ctx.body()) ?? {};
 if (!request.function && request.logicRid) await assertAccess(request.logicRid);
 const fn = (request.function ?? findLogicFunction(request.logicRid, request.functionId ?? request.logicFunctionId, request.versionId, true)) as LogicFunction | undefined;
 if (!fn?.definition?.id || !Array.isArray(fn.implementation?.transforms)) return invalidArgument("Default:InvalidArgument", { reason: "Invalid function" });
 const executionId = crypto.randomUUID();
 const executionStartTimestamp = new Date().toISOString();
 const nodeResults: Record<string, unknown> = Object.create(null);
 const debugMessages: unknown[] = [];
 const executionResult = await executeLogic(fn, request.arguments ?? {}, {executionId, pushMessage: (message) => {
  debugMessages.push({content: message, timestamp: new Date().toISOString()});
  if (message.type === "exitTransform") nodeResults[message.exitTransform.transform] = message.exitTransform.output;
 }});
 addExecution({executionId, logicRid: request.logicRid ?? request.scope ?? "draft", functionId: fn.definition.id, versionId: request.versionId ?? "draft", userId: currentUser().id, callerRid: request.callerRid, executionStartTimestamp, executionEndTimestamp: new Date().toISOString(), arguments: (request.arguments ?? {}) as Record<string, Value>, debugMessages});
 await saveExecutions();
 if (rest === "/execute-async") {
  await kvSet("logic-async-executions", executionId, {userId: currentUser().id, executionResult, nodeResults});
  return json({executionId});
 }
 return json({executionId, executionResult});
};

export default {
 name: "logic-execution",
 prefix: "/eddie-logic-executor/api",
 handle: (ctx) => handleLogicExecution(ctx, ctx.path.slice("/eddie-logic-executor/api".length)),
} satisfies Service;
