import { kvGet, kvSet, pg, transaction } from "../db";
import { isAdminCaller } from "../lib/access";
import { enrollmentExists } from "../lib/enrollment-store";
import { appendPlan, changeApollo } from "../lib/apollo-store";
import { conflict, invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { json, type Service } from "../router";

type Value = Record<string, unknown>;
type Environment = Value & { id: string; enrollmentRid: string; spaces: Record<string, string>; players: Value[]; connected: boolean };
type State = Record<string, Environment>;
const base = "/ai-fde/api";
const prefix = `${base}/enrollments`;
const key = (enrollment: string) => `enrollment:${enrollment}`;
const load = async (enrollment: string) => (await kvGet<State>("mm-environments", key(enrollment))) ?? {};
const save = (enrollment: string, state: State) => kvSet("mm-environments", key(enrollment), state);
const missing = (id: string) => resourceNotFound("Default:NotFound", { mmEnvironmentId: id });

export default {
 name: "mm-environments",
 prefix,
 handle: async ({ path, method, body }) => transaction(async () => {
  const rest = path.slice(base.length);
  const enrollmentMatch = rest.match(/^\/enrollments\/([^/]+)/);
  if (!enrollmentMatch) return undefined;
  if (method !== "GET" && !isAdminCaller()) return permissionDenied();
  await pg`select pg_advisory_xact_lock(hashtext(${key(decodeURIComponent(enrollmentMatch[1]))}))`;
  const root = rest.match(/^\/enrollments\/([^/]+)\/(enabled|mm-environments|unconnected-mm-environments)$/);
  if (root) {
   const enrollment = decodeURIComponent(root[1]);
   const state = await load(enrollment);
   if (root[2] === "enabled" && method === "GET") return json(await enrollmentExists(enrollment));
   if (root[2] === "unconnected-mm-environments" && method === "GET") return json(Object.values(state).filter((item) => !item.connected));
   if (root[2] === "mm-environments" && method === "GET") return json(Object.values(state));
   if (root[2] === "mm-environments" && method === "POST") {
    const input = await body() as Value;
    if (!(await enrollmentExists(enrollment))) return missing(enrollment);
    const id = String(input.mmEnvironmentId ?? input.id ?? crypto.randomUUID());
    if (!id.trim()) return invalidArgument("Default:InvalidArgument", { field: "mmEnvironmentId" });
    if (state[id]) return conflict("Default:Conflict", { mmEnvironmentId: id });
    const environment: Environment = { ...input, id, mmEnvironmentId: id, displayName: String(input.displayName ?? id), enrollmentRid: enrollment, spaces: {}, players: [], connected: false };
    state[id] = environment;
    await save(enrollment, state);
    return json(environment);
   }
  }
  const spaces = rest.match(/^\/enrollments\/([^/]+)\/spaces\/([^/]+)\/mm-environments$/);
  if (spaces && method === "GET") {
   const state = await load(decodeURIComponent(spaces[1]));
   const spaceId = decodeURIComponent(spaces[2]);
   return json(Object.values(state).map((item) => ({ mmEnvironment: item, installationStatus: item.spaces[spaceId] ?? "NOT_INSTALLED", playerSpaceId: spaceId, playerEnvironmentId: item.id })));
  }
  const item = rest.match(/^\/enrollments\/([^/]+)\/mm-environments\/([^/]+)(?:\/(.*))?$/);
  if (!item) return undefined;
  const enrollment = decodeURIComponent(item[1]);
  const id = decodeURIComponent(item[2]);
  const action = item[3] ?? "";
  const state = await load(enrollment);
  const environment = state[id];
  if (!environment) return missing(id);
  if (!action && method === "DELETE") {
   delete state[id];
   await save(enrollment, state);
   return json(null);
  }
  if (!action && method === "PUT") {
   state[id] = { ...environment, ...await body() as Value, id, mmEnvironmentId: id, enrollmentRid: enrollment, spaces: environment.spaces, players: environment.players, connected: environment.connected };
   await save(enrollment, state);
   return json(state[id]);
  }
  if (action === "players" && method === "GET") return json(environment.players);
  if (action === "players/hydrate" && method === "POST") {
   const input = await body() as Value;
   const player = { ...input, id: String(input.id ?? input.playerId ?? crypto.randomUUID()), status: "HYDRATED" };
   environment.players.push(player);
   await save(enrollment, state);
   return json(player);
  }
  if ((action === "reconnect/players" || action === "reconnect/privileged") && method === "POST") {
   environment.connected = true;
   environment.players = environment.players.map((player) => ({ ...player, status: "CONNECTED" }));
   await save(enrollment, state);
   return json(environment);
  }
  const install = action.match(/^spaces\/([^/]+)\/(install|retry-install|uninstall)$/);
  if (install && method === "POST") {
   const spaceId = decodeURIComponent(install[1]);
   const input = await body() as Value;
   const result = await changeApollo((apollo) => {
    const entityId = `${id}:${spaceId}`;
    const existing = apollo.entities.find((entity) => entity.apolloEntityId === entityId);
    const entity = existing ?? { apolloEntityId: entityId, environmentId: id, playerId: String(input.playerName ?? spaceId), productType: "MM_PLAYER", status: "RUNNING" as const, generation: 0, config: input };
    if (!existing) apollo.entities.push(entity);
    entity.generation += 1;
    entity.status = install[2] === "uninstall" ? "STOPPED" : "RUNNING";
    entity.config = input;
    return appendPlan(apollo, entity, install[2].toUpperCase());
   });
   if (install[2] === "uninstall") delete environment.spaces[spaceId];
   else environment.spaces[spaceId] = "INSTALLED";
   await save(enrollment, state);
   return json({ spaceId, status: environment.spaces[spaceId] ?? "UNINSTALLED", planRid: result.planRid });
  }
  return undefined;
 }),
} satisfies Service;
