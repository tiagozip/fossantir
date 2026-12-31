import { kvGet } from "../db";
import { conjureErrorResponse } from "../lib/conjure";
import { json, type Service } from "../router";
import { listSparkProfiles } from "./spark-configuration-service";
import { workbooks } from "./vector";

type Config = Record<string, unknown>;
const object = (value: unknown): Config => value && typeof value === "object" && !Array.isArray(value) ? value as Config : {};
const sparkProfileNotFound = () => conjureErrorResponse("NOT_FOUND","VectorSparkConfigService:SparkProfileNotFound");
const workbookNotFound = () => conjureErrorResponse("NOT_FOUND","VectorSparkConfigService:WorkbookNotFound");
const branchNotFound = () => conjureErrorResponse("NOT_FOUND","VectorSparkConfigService:BranchNotFound");
const profileNotFound = () => conjureErrorResponse("NOT_FOUND","VectorSparkConfigService:ProfileNotFound");
const invalid = () => conjureErrorResponse("INVALID_ARGUMENT","VectorSparkConfigService:InvalidRequest");
const profileSelection = (input: Config) =>
 object(input.sparkProfilesConfig ?? object(input.sparkConfig).profiles ?? input);
const resolve = async (input: Config, mode: string, resource: boolean) => {
 const source = object(input.sparkConfig);
 const selection = profileSelection(input);
 const requested = selection.sparkProfiles ?? [];
 if (!Array.isArray(requested) || requested.some(name => typeof name !== "string")) return invalid();
 const available = new Map((await listSparkProfiles()).map(profile => [profile.name, profile]));
 const config: Config = {...object(object(source.deprecated).config ?? input.config)};
 const resources: Config = {...object(input.resources)};
 for (const name of requested) {
  const profile = available.get(name);
  if (!profile) return sparkProfileNotFound();
  for (const entry of Array.isArray(profile.overrides) ? profile.overrides : []) {
   const {key,value} = object(entry);
   if (typeof key === "string" && value != null) config[key] = String(value);
  }
  const modeConfig = object(object(profile.executionModes)[mode]);
  Object.assign(resources,object(profile.resources),object(modeConfig.resources));
  Object.assign(config,object(modeConfig.config));
 }
 Object.assign(config,object(selection.overrides ?? input.overrides));
 if (resource) {
  const cores = Number(config["spark.executor.cores"]);
  if (Number.isFinite(cores) && cores > 0) resources.cpu = cores;
  const memory = String(config["spark.executor.memory"] ?? "").match(/^(\d+(?:\.\d+)?)([mg])$/i);
  if (memory) resources.memoryMb = Number(memory[1]) * (memory[2].toLowerCase() === "g" ? 1024 : 1);
  return json({resources});
 }
 return json({config});
};

export default {
 name:"vector-spark-config",
 prefix:"/vector/api",
 async handle({path,method,body,url}) {
  const rest = path.slice("/vector/api".length);
  const profile = rest.match(/^\/resolve-spark-config\/profile\/([^/]+)\/execution-mode\/([^/]+)$/);
  const override = rest.match(/^\/resolve-spark-config-with-overrides\/profile\/([^/]+)$/);
  const branch = rest.match(/^\/resolve-spark-config\/workbook\/([^/]+)\/branch\/([^/]+)\/execution-mode\/([^/]+)$/);
  if ((profile || branch) && method !== "GET") return undefined;
  if (override && method !== "POST") return undefined;
  if (!profile && !override && !branch && !(method === "POST" && ["/resolve-resource-config","/resolve-spark-config"].includes(rest))) return undefined;
  const request = method === "POST" ? object(await body()) : {};
  let input = request;
  let mode = typeof request.executionMode === "string" ? request.executionMode : "INTERACTIVE";
  let profileRid = profile?.[1] ?? override?.[1] ?? (typeof request.profileRid === "string" ? request.profileRid : undefined);
  if (branch) {
   const workbook = workbooks.get(decodeURIComponent(branch[1]));
   if (!workbook) return workbookNotFound();
   const selected = workbook.branches.get(decodeURIComponent(branch[2]));
   if (!selected) return branchNotFound();
   const overrideRid = url.searchParams.get("profileOverride");
   const branchProfile = object(selected.settings.profile);
   input = overrideRid ? {...object(selected.settings.sparkProfile)} : {...branchProfile,...object(selected.settings.sparkProfile)};
   profileRid = overrideRid ?? (typeof branchProfile.profileRid === "string" ? branchProfile.profileRid : typeof input.profileRid === "string" ? input.profileRid : undefined);
   mode = decodeURIComponent(branch[3]);
  }
  if (profile) mode = decodeURIComponent(profile[2]);
  if (profileRid) {
   const stored = await kvGet<Config>("vector:profiles",decodeURIComponent(profileRid));
   if (!stored) return profileNotFound();
   input = {...stored,...object(stored.config),...input};
  }
  if (override) {
   const base = profileSelection(input);
   input = {...input,sparkProfilesConfig:{
    ...base,
    ...request,
    overrides: {...object(base.overrides ?? input.overrides), ...object(request.overrides)},
   }};
  }
  return resolve(input,mode,rest === "/resolve-resource-config");
 }
} satisfies Service;
