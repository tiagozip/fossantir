import { runFunction } from "../lib/function-runtime";
import { invalidArgument } from "../lib/conjure";
import { json, type Service } from "../router";

const record = (value: unknown): Record<string, unknown> =>
 value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const plain = (value: unknown): unknown => {
 const input = record(value);
 if (typeof input.type !== "string") return value;
 const body = input[input.type];
 if (body && typeof body === "object" && Object.hasOwn(body, "value")) return record(body).value;
 return body ?? value;
};
const literal = (value: unknown): unknown => {
 if (typeof value === "string") return {type: "string", string: value};
 if (typeof value === "number") return {type: "number", number: value};
 if (typeof value === "boolean") return {type: "boolean", boolean: value};
 return {type: "json", json: value};
};

export default {
 name: "logic-interactive-code",
 prefix: "/eddie-logic-executor/api/execute-interactive-code",
 async handle({method, path, body}) {
  if (method !== "POST" || path !== this.prefix) return undefined;
  const request = (await body()) ?? {};
  if (!Array.isArray(request.files) || request.files.length !== 1 || typeof request.files[0]?.content !== "string") return invalidArgument("Default:InvalidArgument", { reason: "Exactly one source file is required" });
  const parameters = record(request.parameters);
  const result = await runFunction({source: request.files[0].content, entry: request.functionName, language: "typescript", signature: {inputs: Object.keys(parameters).map((name) => ({name})), output: record(record(request.output).single).dataType}, input: Object.fromEntries(Object.entries(parameters).map(([name, value]) => [name, plain(value)])), timeoutMs: 5000, memoryLimitMb: 128});
  return json({executionResult: result.ok ? {type: "success", success: {returnValue: literal(result.value)}} : {type: "failed", failed: result.error}, logs: result.logs});
 },
} satisfies Service;
