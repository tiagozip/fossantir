import { kvGet, kvSet, migrate, pg, transaction } from "../db";
import { conflict, invalidArgument, permissionDenied } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";

type Entity = { localId: string; remoteId: string; [key: string]: unknown };
type Realm = { localRealm: string; remoteRealm: string; [key: string]: unknown };
const prefix = "/multipass/api/peering";
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const entitiesValid = (items: unknown): items is Entity[] => Array.isArray(items) && items.every(item => object(item) && typeof item.localId === "string" && item.localId.length > 0 && typeof item.remoteId === "string" && item.remoteId.length > 0);
const realmsValid = (items: unknown): items is Realm[] => Array.isArray(items) && items.every(item => object(item) && typeof item.localRealm === "string" && item.localRealm.length > 0 && typeof item.remoteRealm === "string" && item.remoteRealm.length > 0);
const updateMappings = async (run: () => Promise<Response>) => {
 try {
  return await transaction(run);
 } catch (error) {
  if ((error as { errno?: string }).errno === "23505") return conflict("Default:Conflict");
  throw error;
 }
};
const strings = (items: unknown): items is string[] => Array.isArray(items) && items.every(item => typeof item === "string");
const allEntities = async (): Promise<Entity[]> => (await pg`select document from multipass_peering_entities order by local_id`).map(row => row.document);
const allRealms = async (): Promise<Realm[]> => (await pg`select document from multipass_peering_realms order by local_realm`).map(row => row.document);
const putEntities = async (items: Entity[]) => {
 for (const item of items) await pg`insert into multipass_peering_entities (local_id, remote_id, document) values (${item.localId}, ${item.remoteId}, ${item}) on conflict (local_id) do update set remote_id = excluded.remote_id, document = excluded.document`;
};
const putRealms = async (items: Realm[]) => {
 for (const item of items) await pg`insert into multipass_peering_realms (local_realm, remote_realm, document) values (${item.localRealm}, ${item.remoteRealm}, ${item}) on conflict (local_realm) do update set remote_realm = excluded.remote_realm, document = excluded.document`;
};

export default {
 name: "multipass-peering",
 prefix,
 async handle({ path, method, body }) {
  const operation = path.slice(prefix.length);
  if (!(method === "GET" && operation === "/state") && !(method === "PUT" && ["/entities", "/entities/local", "/entities/remote", "/realms", "/realms/local", "/realms/remote", "/export", "/import"].includes(operation)) && !(method === "DELETE" && ["/entities", "/realms"].includes(operation))) return undefined;
  if (operation !== "/state" && !currentUser().isAdmin) return permissionDenied();
  await migrate();
  if (operation === "/state") {
   return transaction(async () => {
    await pg`select pg_advisory_xact_lock(224129)`;
    const saved = await kvGet<{systemId: string}>("multipass-peering", "state");
    const state = saved ?? { systemId: crypto.randomUUID() };
    if (!saved) await kvSet("multipass-peering", "state", state);
    const [counts] = await pg`
      select
        (select count(*) from multipass_peering_entities) as entities,
        (select count(*) from multipass_peering_realms) as realms
    `;
    return json({ ...state, entityCount: Number(counts.entities), realmMappingCount: Number(counts.realms) });
   });
  }
  const input = await body();
  if (!object(input) && !Array.isArray(input)) return invalidArgument();
  const request = object(input) ? input : {};
  if (operation === "/export") {
   if (request.localIds !== undefined && !strings(request.localIds)) return invalidArgument();
   if (request.localRealms !== undefined && !strings(request.localRealms)) return invalidArgument();
   return json({ entities: (await allEntities()).filter(item => !request.localIds || (request.localIds as string[]).includes(item.localId)), realmMappings: (await allRealms()).filter(item => !request.localRealms || (request.localRealms as string[]).includes(item.localRealm)) });
  }
  if (operation === "/import") {
   const payload = object(request.payload) ? request.payload : request;
   const entities = payload.entities ?? [];
   const realms = payload.realmMappings ?? [];
   if (!entitiesValid(entities) || !realmsValid(realms)) return invalidArgument();
   return updateMappings(async () => {
    await putEntities(entities);
    await putRealms(realms);
    return json({ importedEntities: entities.length, importedRealmMappings: realms.length });
   });
  }
  const isEntity = operation.startsWith("/entities");
  if (operation.endsWith("/local") || operation.endsWith("/remote")) {
   const local = operation.endsWith("/local");
   const field = isEntity ? local ? "localId" : "remoteId" : local ? "localRealm" : "remoteRealm";
   const ids = Array.isArray(input) ? input : request[`${field}s`];
   if (!strings(ids)) return invalidArgument();
   return isEntity ? json({ entities: (await allEntities()).filter(item => ids.includes(item[field] as string)) }) : json({ realmMappings: (await allRealms()).filter(item => ids.includes(item[field] as string)) });
  }
  if (method === "DELETE") {
   const ids = Array.isArray(input) ? input : request[isEntity ? "localIds" : "localRealms"];
   if (!strings(ids)) return invalidArgument();
   const deleted = isEntity ? await pg`delete from multipass_peering_entities where local_id = any(${ids}) returning local_id` : await pg`delete from multipass_peering_realms where local_realm = any(${ids}) returning local_realm`;
   return json({ deleted: deleted.length });
  }
  const items = Array.isArray(input) ? input : request[isEntity ? "entities" : "realmMappings"];
  if (isEntity ? !entitiesValid(items) : !realmsValid(items)) return invalidArgument();
  return updateMappings(async () => {
   if (isEntity) await putEntities(items as Entity[]);
   else await putRealms(items as Realm[]);
   return json(isEntity ? { entities: await allEntities() } : { realmMappings: await allRealms() });
  });
 },
} satisfies Service;
