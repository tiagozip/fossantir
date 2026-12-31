import { createHash } from "node:crypto";
import { latest, readDocuments, scopesForDocument } from "../lib/app-config-store";
import { json, type Service } from "../router";

type Entry = Record<string, unknown>;
const record = (value: unknown): Entry =>
 value !== null && typeof value === "object" && !Array.isArray(value) ? value as Entry : {};
const entries = (value: unknown): Entry[] => Array.isArray(value) ? value.map(record) : Object.values(record(value)).map(record);
const prefix = "/video-api/api/config";

const configuration = async () => {
 const documents = await readDocuments();
 const namespaces = scopesForDocument("video-app-config", "ri.video..app.config", documents).sort();
 return Object.fromEntries(namespaces.map(scope => {
  const revision = latest(documents, "video-app-config", scope, "ri.video..app.config");
  const content = record(revision?.content);
  const namespace = scope.startsWith("namespace:") ? scope.slice("namespace:".length) : scope;
  return [namespace, { version: revision?.version ?? 0, streams: entries(content.streams), observations: entries(content.observations) }];
 }));
};

export default {
 name: "video-config",
 prefix,
 async handle(ctx) {
  if (ctx.method !== "GET") return undefined;
  const path = ctx.path.slice(prefix.length);
  const stream = /^\/(v2\/stream|v3\/streams|v3\/streams-namespaced)\/([^/]+)$/.exec(path);
  if (!stream && !["", "/version", "/observations", "/observations-by-namespace"].includes(path)) return undefined;
  const namespaces = await configuration();
  const values = Object.values(namespaces);
  const version = createHash("sha256").update(JSON.stringify(namespaces)).digest("hex");
  if (path === "/version") return json(version);
  if (path === "") return json({ version, namespaces });
  if (path === "/observations") return json(values.flatMap(value => value.observations));
  if (path === "/observations-by-namespace") return json(Object.fromEntries(Object.entries(namespaces).map(([namespace, value]) => [namespace, value.observations])));
  if (!stream) return undefined;
  const edgeNodeId = decodeURIComponent(stream[2]);
  const filtered = Object.fromEntries(Object.entries(namespaces).map(([namespace, value]) => [namespace, value.streams.filter(item => item.edgeNodeId === edgeNodeId || (Array.isArray(item.edgeNodeIds) && item.edgeNodeIds.includes(edgeNodeId)))]));
  if (stream[1] === "v3/streams-namespaced") return json(filtered);
  return json(Object.values(filtered).flat());
 },
} satisfies Service;
