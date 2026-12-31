import { kvGet, kvSet, migrate } from "../db";
import { invalidArgument, permissionDenied } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";

const prefix = "/ai-fde/api/artifact-peer-config";
const namespace = "artifact-peering-config";
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

export default {
 name: namespace,
 prefix,
 handle: async ({ path, method, body }) => {
  if (method !== "PUT") return undefined;
  const action = path.slice(prefix.length);
  if (action !== "/get-artifact-peering-config" && action !== "/set-artifact-peering-config") return undefined;
  const request: unknown = await body();
  if (!object(request) || typeof request.relationshipRid !== "string" || !request.relationshipRid) return invalidArgument("ArtifactPeering:InvalidRelationship");
  const { relationshipRid } = request;
  const producers = request.producers ?? [];
  if (!Array.isArray(producers) || !producers.every((p) => typeof p === "string" && p.length)) return invalidArgument("ArtifactPeering:InvalidProducers");
  const selection = { relationshipRid, producers: [...new Set(producers)].sort() };
  const key = `${relationshipRid}:${JSON.stringify(selection.producers)}`;
  if (action === "/get-artifact-peering-config") return json((await kvGet(namespace, key)) ?? { ...selection, isArp: false });
  if (!currentUser().isAdmin) return permissionDenied();
  const { relationshipRid: _relationship, producers: _producers, config: nested, ...fields } = request;
  const config = nested ?? fields;
  if (!object(config) || (config.isArp !== undefined && typeof config.isArp !== "boolean")) return invalidArgument("ArtifactPeering:InvalidConfig");
  const stored = { isArp: false, ...config, ...selection };
  await migrate();
  await kvSet(namespace, key, stored);
  return json(stored);
 },
} satisfies Service;
