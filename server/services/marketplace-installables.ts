import { kvGet, kvSet, pg, transaction } from "../db";
import { permissionDenied } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { sha256 } from "../lib/marketplace-package";
import { documentationOf, loadBlockSets, publishedShapes, type State, type Version } from "./block-sets";
import { json, type Service } from "../router";
import { allMarketplaceProducts } from "./marketplace-data";
import { releaseState } from "./product-automation";

const obj = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const array = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const decode = (value: string) => decodeURIComponent(value);
const failure = (name: string) => json({ errorCode: "NOT_FOUND", errorName: name, parameters: {}, errorInstanceId: crypto.randomUUID() }, 404);
const demo = (rid: string, id: string) => allMarketplaceProducts.find((product) => product.marketplace.rid === rid && [product.id, product.latestVersion.versionId, product.latestVersion.displayVersion].includes(id));
const find = (state: State, rid: string, id: string) => {
 const saved = Object.hasOwn(state.versions, id) ? state.versions[id] : undefined;
 if (saved?.marketplaceRid === rid && saved.status === "finalized") return saved;
 const product = demo(rid, id);
 if (!product) return undefined;
 const version = product.latestVersion;
 return {
  id: version.versionId, blockSetId: product.id, marketplaceRid: rid, status: "finalized", metadata: { version: version.displayVersion, name: version.about.fallbackTitle },
  specs: { blocks: {} }, shapes: version.shapes_Conjure as unknown as Record<string, unknown>, documentation: version.documentation, changelog: version.changelog, attachments: {}, createdAt: version.createdAt, apis: null, inputAbout: {}, inputMetadata: {},
 } satisfies Version;
};
const versions = (state: State, rid: string) => {
 const saved = Object.values(state.versions).filter((version) => version.marketplaceRid === rid && version.status === "finalized").sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
 return [...saved, ...allMarketplaceProducts.filter((product) => product.marketplace.rid === rid && !saved.some((version) => version.id === product.latestVersion.versionId)).flatMap((product) => find(state, rid, product.id) ?? [])];
};
const isDeprecated = (state: State, version: Version) => version.metadata.deprecationStatus === "DEPRECATED" || (version.metadata.deprecationStatus !== "NOT_DEPRECATED" && (state.products[version.blockSetId]?.deprecated ?? false));
const metadata = (state: State, version: Version) => {
 const product = demo(version.marketplaceRid, version.id);
 const base = product ? {
  about: { fallbackTitle: product.latestVersion.about.fallbackTitle, fallbackDescription: product.latestVersion.about.fallbackDescription, localizedTitle: {}, localizedDescription: {} },
  tagsV2: Object.fromEntries(product.latestVersion.attributes.categorizedTagsV2.map((entry) => [entry.category, entry.appliedTags])),
 } : { about: { ...obj(version.metadata.about), fallbackTitle: String(obj(version.metadata.about).fallbackTitle || (state.products[version.blockSetId]?.metadata.name ?? version.metadata.name ?? version.blockSetId)), fallbackDescription: String(obj(version.metadata.about).fallbackDescription ?? ""), localizedTitle: obj(obj(version.metadata.about).localizedTitle), localizedDescription: obj(obj(version.metadata.about).localizedDescription) }, tagsV2: obj(version.metadata.tagsV2) };
 const deprecated = isDeprecated(state, version);
 return { id: version.blockSetId, versionId: version.id, version: version.metadata.version ?? version.id, creationTimestamp: version.createdAt, ...base, tagsV2: { ...base.tagsV2, ...(deprecated ? { PRODUCT_STATUS: ["deprecated"] } : {}) }, configurationItems: {}, configurationGroups: {}, tags: [], requiresTermsAndConditionsAck: false, buildOption: { type: "all", all: {} }, productAttribution: null, recalledVersions: [], defaultInstallationSettings: { buildSettings: { buildOption: { type: "required", required: {} } } } };
};
const block = (version: Version, id: string) => {
 const candidate = obj(obj(version.specs.blocks)[id]);
 const manifest = version.manifest?.blocks.find((entry) => entry.id === id);
 if (!manifest && !Object.hasOwn(obj(version.specs.blocks), id)) return undefined;
 const spec = manifest ?? candidate;
 return { id, versionId: id, version: version.metadata.version ?? version.id, internal: { blockV1: { inputs: {}, outputs: {}, configuration: {}, ...spec } }, ...spec };
};
type CommittedBlock = { blockId: string; blockVersionId: string; blockVersion: number; block: Record<string, unknown>; resolvedInputs: unknown; resolvedOutputs: unknown; status: string };
const committedBlock = async (id: string) => {
 const saved = await kvGet<CommittedBlock>("marketplace-block-versions", `version:${id}`);
 if (saved?.status !== "COMMITTED") return undefined;
 return { id: saved.blockId, blockVersionId: saved.blockVersionId, versionId: saved.blockVersionId, version: String(saved.blockVersion), internal: { blockV1: { inputs: saved.resolvedInputs ?? [], outputs: saved.resolvedOutputs ?? [], configuration: obj(saved.block).configuration ?? {} } } };
};
const page = <T>(items: T[], url: URL, body?: unknown) => {
 const input = obj(body);
 const offset = Math.max(0, Number(input.pageToken ?? url.searchParams.get("pageToken")) || 0);
 const limit = Math.max(1, Math.min(1000, Number(input.limit ?? url.searchParams.get("limit")) || 100));
 return { values: items.slice(offset, offset + limit), nextPageToken: offset + limit < items.length ? String(offset + limit) : null };
};
const blocksOf = (version: Version) => Object.fromEntries(
 [...(version.manifest?.blocks ?? []).map((entry) => [entry.id, entry] as const), ...Object.entries(obj(version.specs.blocks))]
  .map(([id, entry]) => [id, { ...obj(entry), blockVersionId: obj(entry).blockVersionId ?? id }]),
);
const detail = (state: State, version: Version) => ({ blockSet: { id: version.blockSetId, metadata: state.products[version.blockSetId]?.metadata ?? version.metadata, blocks: blocksOf(version) }, versionId: version.id });
const productMetadata = async (rid: string, version: Version) => {
 const release = await releaseState(rid, version.blockSetId);
 return json({ metadata: { productVersionId: version.id, displayVersion: version.metadata.version ?? version.id, releaseChannels: release.channels[version.id] ?? [], activeRecalls: Object.fromEntries(release.recalls.filter((recall) => recall.active && recall.blockSetVersions.includes(version.id)).map((recall) => [recall.id, recall])) } });
};
const diff = (before: unknown, after: unknown) => {
 const a = obj(before), b = obj(after);
 return { added: Object.keys(b).filter((key) => !Object.hasOwn(a, key)), removed: Object.keys(a).filter((key) => !Object.hasOwn(b, key)), modified: Object.keys(b).filter((key) => Object.hasOwn(a, key) && sha256(a[key]) !== sha256(b[key])) };
};

export default {
 name: "marketplaceInstallablesService",
 prefix: "/marketplace/api/installation-app-service",
 async handle(ctx) {
  const rest = ctx.path.slice("/marketplace/api/installation-app-service".length);
  const { method, url } = ctx;
  if (!rest) return undefined;
  if (method === "POST" && (rest === "/block-set-diff" || rest === "/block-set-diff-from-empty")) {
   const request = obj(await ctx.body());
   const fromEmpty = rest === "/block-set-diff-from-empty";
   const before = fromEmpty ? {} : obj(request.before ?? request.previous ?? request.oldBlockSet ?? request.from);
   const after = request.after ?? request.current ?? request.blockSet ?? request.to ?? request;
   const beforeId = fromEmpty ? "" : String(request.beforeVersionId ?? request.fromVersionId ?? "");
   const afterId = String(request.afterVersionId ?? request.toVersionId ?? "");
   if (!beforeId && !afterId) return json(diff(before, after));
   const state = await loadBlockSets();
   const snapshot = (id: string, fallback: unknown) => {
    if (!Object.hasOwn(state.versions, id)) return fallback;
    const version = state.versions[id];
    return { ...version.metadata, ...version.specs };
   };
   return json(diff(snapshot(beforeId, before), snapshot(afterId, after)));
  }
  const state = await loadBlockSets();
  let match = rest.match(/^\/installable\/([^/]+)\/block\/versions\/batchGet$/);
  if (match && method === "POST") {
   const rid = decode(match[1]);
   const request = obj(await ctx.body());
   const ids = array(request.blockVersions ?? request.blockVersionIds);
   const responses: Record<string, unknown> = {};
   for (const raw of ids) {
    const id = String(raw);
    const found = (await committedBlock(id)) ?? versions(state, rid).map((version) => block(version, id)).find(Boolean);
    if (found) responses[id] = found;
   }
   return json({ responses });
  }
  match = rest.match(/^\/installable\/([^/]+)\/blockSet\/version\/batchGet$/);
  if (match && method === "POST") {
   const rid = decode(match[1]);
   const request = obj(await ctx.body());
   const ids = array(request.blockSetVersionIds ?? request.versionIds);
   const responses = Object.fromEntries(ids.flatMap((raw) => {
    const id = String(raw);
    const version = find(state, rid, id);
    return version ? [[id, { id: version.blockSetId, versionId: version.id, version: String(version.metadata.version ?? version.id), ...detail(state, version) }]] : [];
   }));
   return json({ responses });
  }
  match = rest.match(/^\/(?:installable\/)?([^/]+)\/blockSet\/([^/]+)\/block\/versions\/([^/]+)$/);
  if (match && method === "GET") {
   const version = find(state, decode(match[1]), decode(match[2]));
   const found = version && ((await committedBlock(decode(match[3]))) ?? block(version, decode(match[3])));
   return found ? json(found) : failure("MarketplaceProduct:VersionNotFound");
  }
  match = rest.match(/^\/installable\/v2\/([^/]+)\/blockSet\/version\/([^/]+)\/resolve-presets$/);
  if (match && method === "POST") {
   const version = find(state, decode(match[1]), decode(match[2]));
   if (!version) return failure("MarketplaceProduct:VersionNotFound");
   const input = obj(await ctx.body());
   const available = publishedShapes(version).inputShapes;
   const presets = obj(input.presets ?? input.inputPresets ?? input);
   const resolvedPresets = Object.fromEntries(
    Object.entries(presets).filter(([key]) => Object.hasOwn(available, key)),
   );
   return json({ resolvedPresets, presets: resolvedPresets, inputShapes: available });
  }
  match = rest.match(/^\/installable\/([^/]+)\/blockSet\/version\/([^/]+)\/deprecationStatus$/);
  if (match && method === "POST") {
   const rid = decode(match[1]);
   const version = find(state, rid, decode(match[2]));
   if (!version) return failure("MarketplaceProduct:VersionNotFound");
   const user = currentUser();
   if (!user.isAdmin && !Object.values(state.versions).some((entry) => entry.blockSetId === version.blockSetId && entry.createdBy === user.id)) return permissionDenied(undefined, { blockSetVersionId: version.id });
   const request = await ctx.body();
   const status = typeof request === "string" || typeof request === "boolean" ? request : obj(request).deprecationStatus ?? obj(request).status;
   if (![true, false, "deprecated", "notDeprecated", "DEPRECATED", "NOT_DEPRECATED"].includes(status)) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
   const deprecated = status === true || status === "deprecated" || status === "DEPRECATED";
   await transaction(async () => {
    await pg`select pg_advisory_xact_lock(7126109)`;
    const current = await loadBlockSets();
    current.versions[version.id] ??= { ...version, createdBy: user.id };
    current.versions[version.id].metadata.deprecationStatus = deprecated ? "DEPRECATED" : "NOT_DEPRECATED";
    await kvSet("block-set-service", "state", current);
   });
   return json({ deprecationStatus: deprecated ? "deprecated" : "notDeprecated" });
  }
  match = rest.match(/^\/installable\/([^/]+)\/mavenProductId\/([^/]+)\/version\/([^/]+)\/productMetadata$/);
  if (match && method === "GET") {
   const rid = decode(match[1]), productId = decode(match[2]), requested = decode(match[3]);
   const version = versions(state, rid).find((entry) => entry.blockSetId === productId && (entry.id === requested || entry.metadata.version === requested));
   if (!version) return failure("MarketplaceProduct:VersionNotFound");
   return productMetadata(rid, version);
  }
  match = rest.match(/^\/installable\/([^/]+)\/product\/version\/([^/]+)\/productMetadata$/);
  if (match && method === "GET") {
   const rid = decode(match[1]), id = decode(match[2]);
   if (demo(rid, id)) return undefined;
   const version = find(state, rid, id);
   return version ? productMetadata(rid, version) : failure("MarketplaceProduct:VersionNotFound");
  }
  match = rest.match(/^\/([^/]+)\/mavenProductId\/([^/]+)\/blockSetVersions$/);
  if (match && method === "POST") {
   const rid = decode(match[1]), id = decode(match[2]);
   const items = versions(state, rid).filter((version) => version.blockSetId === id);
   const result = page(items.map((version) => ({ versionId: version.id, versionName: version.metadata.version ?? version.id })), url, await ctx.body());
   return json({ versions: result.values, nextPageToken: result.nextPageToken });
  }
  match = rest.match(/^\/([^/]+)\/product\/tracked-by-apollo\/list$/);
  if (match && method === "GET") {
   const items = versions(state, decode(match[1])).filter((version) => version.metadata.trackedByApollo === true);
   return json({ versions: items.map((version) => ({ productId: version.blockSetId, versionId: version.id })) });
  }
  match = rest.match(/^\/([^/]+)\/product\/(?:([^/]+)\/)?list$/);
  if (match && method === "GET") {
   const rid = decode(match[1]), productId = match[2] && decode(match[2]);
   const items = versions(state, rid).filter((version) => !productId || version.blockSetId === productId).filter((version) => !url.searchParams.has("deprecationStatus") || (isDeprecated(state, version) ? "DEPRECATED" : "NOT_DEPRECATED") === (url.searchParams.get("deprecationStatus") === "deprecated" ? "DEPRECATED" : url.searchParams.get("deprecationStatus") === "notDeprecated" ? "NOT_DEPRECATED" : url.searchParams.get("deprecationStatus")));
   const result = page(items.map((version) => ({ productId: version.blockSetId, versionId: version.id, versionName: version.metadata.version ?? version.id, metadata: metadata(state, version) })), url);
   return json({ products: result.values, versions: result.values, values: result.values, nextPageToken: result.nextPageToken });
  }
  match = rest.match(/^\/([^/]+)\/blockSet\/list$/);
  if (match && method === "POST") {
   const rid = decode(match[1]), request = obj(await ctx.body());
   const query = String(request.query ?? request.searchQuery ?? "").toLowerCase();
   const items = [...new Set(versions(state, rid).map((version) => version.blockSetId))].filter((id) => !query || id.toLowerCase().includes(query) || JSON.stringify(state.products[id]?.metadata ?? {}).toLowerCase().includes(query));
   return json(page(items.map((id) => ({ id, metadata: state.products[id]?.metadata ?? {}, deprecated: state.products[id]?.deprecated ?? false })), url, request));
  }
  match = rest.match(/^\/([^/]+)\/blockSet\/([^/]+)$/);
  if (match && method === "POST") {
   const rid = decode(match[1]), id = decode(match[2]);
   const items = versions(state, rid).filter((version) => version.blockSetId === id).map((version) => ({ versionId: version.id, versionName: version.metadata.version ?? version.id }));
   if (!items.length) return failure("MarketplaceProduct:BlockSetNotFound");
   const result = page(items, url, await ctx.body());
   return json({ versions: result.values, nextPageToken: result.nextPageToken });
  }
  match = rest.match(/^\/(?:installable\/(?:v2\/)?)?([^/]+)\/blockSet\/version\/([^/]+)(?:\/(metadata|shapes\/roots|documentation|changelog|attachments\/[^/]+(?:\/use-cookie-auth)?))?$/);
  if (match && method === "GET") {
   const version = find(state, decode(match[1]), decode(match[2]));
   if (!version) return failure("MarketplaceProduct:VersionNotFound");
   const sub = match[3];
   if (sub?.startsWith("attachments/")) {
    const id = decode(sub.split("/")[1]);
    const attachment = Object.hasOwn(version.attachments, id) ? version.attachments[id] : undefined;
    if (attachment) return new Response(Buffer.from(attachment.bytes, "base64"), { headers: { "content-type": attachment.mimeType, "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(attachment.filename).replace(/['()]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`, "x-content-type-options": "nosniff" } });
    return demo(version.marketplaceRid, version.id) ? undefined : failure("BlockSetService:AttachmentNotFound");
   }
   if (sub === "documentation") return json(demo(version.marketplaceRid, version.id) ? version.documentation : documentationOf(version));
   if (sub === "changelog") return json(version.changelog);
   if (sub === "metadata") return json(metadata(state, version));
   if (sub === "shapes/roots") return json({ rootShapes: obj(version.shapes.outputShapes), ...publishedShapes(version) });
   if (rest.startsWith("/installable/")) return json({ metadata: metadata(state, version), shapes: publishedShapes(version) });
   return json(detail(state, version));
  }
  return undefined;
 },
} satisfies Service;
