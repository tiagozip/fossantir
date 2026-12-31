import { invalidArgument } from "../lib/conjure";
import { json, type Service } from "../router";
import { getFunctionRecord } from "./function-registry";

const suffix = "/functions/pending/specs/batch";
const handle: Service["handle"] = async ({method, path, body}) => {
 if (method !== "POST" || !path.endsWith(suffix)) return undefined;
 const request = await body();
 if (!Array.isArray(request?.entries) || !request.entries.every((entry: {functionRid?: unknown; version?: unknown}) => typeof entry?.functionRid === "string" && typeof entry?.version === "string")) return invalidArgument();
 return json({entries: request.entries.map((entry: {functionRid: string; version: string}) => {
  const spec = getFunctionRecord(entry.functionRid)?.pendingSpecs?.find(spec => spec.version === entry.version);
  return {...entry, result: spec ? {type: "pending", pending: {spec, pendingReason: {type: "unspecified", unspecified: {}}}} : {type: "notFound", notFound: {}}};
 })});
};
export default {name: "pending-functions", prefix: `/ai-fde/api${suffix}`, handle} satisfies Service;
export const registryPendingFunctions = {name: "registry-pending-functions", prefix: `/function-registry/api${suffix}`, handle} satisfies Service;
