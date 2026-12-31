import { kvGet, kvSet } from "../db";
import { authorize, READ, requireWrite } from "../lib/access";
import { byRid } from "../lib/store";
import { json, type Service } from "../router";
import {
  allInstallations,
  installationByRid,
  removeInstallation,
} from "./marketplace-install";

type Entry = Record<string, unknown> & {
  rid: string;
  namespaceRid: string;
  installationName: string;
  apolloEntityId?: string;
};
type Settings = Record<string, unknown>;
const namespace = "install-manager";
const asRecord = (input: unknown): Record<string, unknown> =>
  input && typeof input === "object" && !Array.isArray(input)
    ? (input as Record<string, unknown>)
    : {};
const values = (input: unknown) =>
  Array.isArray(input) ? input.map(String) : [];
const decode = (value: string) => decodeURIComponent(value);
const page = <T>(items: T[], payload: Record<string, unknown>) => {
  const offset = Math.max(0, Math.trunc(Number(payload.pageToken) || 0));
  const size = Math.min(500, Math.max(1, Math.trunc(Number(payload.pageSize) || 100)));
  return {
    values: items.slice(offset, offset + size),
    nextPageToken: offset + size < items.length ? String(offset + size) : null,
  };
};
const list = async () =>
  (await kvGet<Entry[]>(namespace, "installations")) ?? [];
const settings = async () =>
  (await kvGet<Record<string, Settings>>(namespace, "settings")) ?? {};
const error = (name: string, id: string) =>
  json(
    {
      errorCode: "NOT_FOUND",
      errorName: "Default:NotFound",
      parameters: { [name]: id },
      errorInstanceId: crypto.randomUUID(),
    },
    { status: 404 },
  );
const normalize = (input: Record<string, unknown>, current?: Entry): Entry => {
  const location = asRecord(input.installationLocation);
  const blockSet = asRecord(input.blockSet);
  return {
    ...current,
    ...input,
    rid: String(
      input.installationRid ??
        input.rid ??
        current?.rid ??
        `ri.install-manager.main.installation.${crypto.randomUUID()}`,
    ),
    namespaceRid: String(
      input.namespaceRid ??
        location.namespaceRid ??
        current?.namespaceRid ??
        "",
    ),
    installationName: String(
      input.installationName ??
        input.name ??
        blockSet.installationName ??
        current?.installationName ??
        "",
    ),
    apolloEntityId: String(
      input.apolloEntityId ?? current?.apolloEntityId ?? "",
    ),
  };
};
const all = async () => {
  const own = await list();
  const market = allInstallations()
    .filter((entry) => !own.some((existing) => existing.rid === entry.rid))
    .map((entry) => ({
      rid: entry.rid,
      namespaceRid: byRid(entry.projectRid)?.parent ?? entry.projectRid,
      installationName: entry.installSuffix ?? entry.productId,
      apolloEntityId: "",
      blockSetId: entry.productId,
      blockSetVersionId: entry.versionId,
      projectRid: entry.projectRid,
    }));
  const decisions = new Map<string, Promise<boolean>>();
  const readable = (rid: unknown) => {
    if (typeof rid !== "string" || !rid) return Promise.resolve(true);
    const known = decisions.get(rid);
    if (known) return known;
    const decision = authorize(rid, READ).then((result) => result.allowed);
    decisions.set(rid, decision);
    return decision;
  };
  const out: Entry[] = [];
  for (const entry of [...own, ...market])
    if ((await readable(entry.namespaceRid)) && (await readable(entry.projectRid)))
      out.push(entry);
  return out;
};

export default {
  name: "install-manager",
  prefix: "/marketplace/api",
  async handle({ path, method, body }: Parameters<Service["handle"]>[0]) {
    const rest = path.slice("/marketplace/api".length);
    if (!rest.startsWith("/install-manager/")) return undefined;
    const payload =
      method === "POST" || method === "PUT" ? asRecord(await body()) : {};
    if (
      (method === "POST" &&
        rest === "/install-manager/installations/create/block-set") ||
      (method === "POST" &&
        rest ===
          "/install-manager/installations/manage-existing-this-endpoint-will-be-removed-again") ||
      (method === "PUT" &&
        rest === "/install-manager/installations/put/block-set")
    ) {
      const entries = await list();
      const input = asRecord(payload.installation ?? payload);
      const wanted = String(input.installationRid ?? input.rid ?? "");
      const location = normalize(input);
      const existing = entries.find(
        (entry) =>
          entry.rid === wanted ||
          (entry.namespaceRid === location.namespaceRid &&
            entry.installationName === location.installationName),
      );
      const entry = { ...normalize(input, existing), ...(existing ? { rid: existing.rid } : {}) };
      if (existing) await requireWrite(existing.namespaceRid);
      if (entry.namespaceRid) await requireWrite(entry.namespaceRid);
      if (!entry.namespaceRid || !entry.installationName)
        return json(
          {
            errorCode: "INVALID_ARGUMENT",
            errorName: "Default:InvalidArgument",
            parameters: {
              namespaceRid: entry.namespaceRid,
              installationName: entry.installationName,
            },
          },
          { status: 400 },
        );
      if (existing) entries[entries.indexOf(existing)] = entry;
      else entries.push(entry);
      await kvSet(namespace, "installations", entries);
      return json(entry);
    }
    if (method === "POST" && rest === "/install-manager/installations/list") {
      const entries = await all();
      const filtered = entries.filter(
        (entry) =>
          (!payload.namespaceRid ||
            entry.namespaceRid === payload.namespaceRid) &&
          (!payload.apolloEntityId ||
            entry.apolloEntityId === payload.apolloEntityId),
      );
      const result = page(filtered, payload);
      return json({ ...result, installations: result.values });
    }
    if (
      method === "POST" &&
      rest === "/install-manager/installations/installation-rid/batch-get"
    ) {
      const ids = values(
        payload.installationRids ?? payload.rids ?? payload.installations,
      );
      const entries = (await all()).filter((item) => ids.includes(item.rid));
      return json({
        installations: Object.fromEntries(
          entries.map((item) => [item.rid, item]),
        ),
        values: entries,
      });
    }
    const entity = rest.match(
      /^\/install-manager\/installations\/entity-id\/([^/]+)(\/list)?$/,
    );
    if (entity) {
      const id = decode(entity[1]);
      const entries = (await all()).filter(
        (item) => item.apolloEntityId === id,
      );
      if (method === "POST" && entity[2]) {
        const result = page(entries, payload);
        return json({ ...result, installations: result.values });
      }
      if (method === "GET" && !entity[2])
        return entries.length ? json(entries[0]) : error("apolloEntityId", id);
    }
    if (
      method === "POST" &&
      (rest === "/install-manager/managed-namespaces" ||
        rest === "/install-manager/namespaces/release-management")
    ) {
      const entries = await all();
      const configs = await settings();
      const ids = [
        ...new Set([
          ...entries.map((item) => item.namespaceRid),
          ...Object.keys(configs),
        ]),
      ].filter(
        (id) =>
          (!payload.namespaceRids || values(payload.namespaceRids).includes(id)) &&
          (rest !== "/install-manager/namespaces/release-management" ||
            configs[id]?.isTargetEnvironment === true),
      ).sort((left, right) =>
        Number(configs[left]?.sortPriority ?? 0) - Number(configs[right]?.sortPriority ?? 0) ||
        left.localeCompare(right),
      );
      return json(page(ids.map((rid) => ({
        rid,
        namespaceRid: rid,
        displayMetadata: {
          namespaceName: byRid(rid)?.name ?? rid,
          sortPriority: configs[rid]?.sortPriority ?? 0,
        },
        releaseManagementSettings: configs[rid] ?? null,
        installationCount: entries.filter((item) => item.namespaceRid === rid)
          .length,
      })), payload));
    }
    const match = rest.match(
      /^\/install-manager\/namespaces\/([^/]+)(?:\/(release-management-settings|installations\/([^/]+)(?:\/block-set)?))?$/,
    );
    if (!match) return undefined;
    const rid = decode(match[1]);
    const part = match[2];
    if (method === "PUT" && part === "release-management-settings") {
      await requireWrite(rid);
      const configs = await settings();
      configs[rid] = payload;
      await kvSet(namespace, "settings", configs);
      return json({
        namespaceRid: rid,
        releaseManagementSettings: configs[rid],
      });
    }
    if (method === "GET" && !part) {
      const entries = (await all()).filter((item) => item.namespaceRid === rid);
      const configs = await settings();
      if (!entries.length && !configs[rid] && !byRid(rid))
        return error("namespaceRid", rid);
      return json({
        rid,
        namespaceRid: rid,
        displayMetadata: {
          namespaceName: byRid(rid)?.name ?? rid,
          sortPriority: configs[rid]?.sortPriority ?? 0,
        },
        installations: entries,
        releaseManagementSettings: configs[rid] ?? null,
      });
    }
    if (!match[3]) return undefined;
    const name = decode(match[3]);
    if (method === "DELETE" && !rest.endsWith("/block-set")) {
      const entries = await list();
      const target = (await all()).find(
        (item) => item.namespaceRid === rid && item.installationName === name,
      );
      if (!target) return error("installationName", name);
      await requireWrite(rid);
      await kvSet(
        namespace,
        "installations",
        entries.filter((item) => item.rid !== target.rid),
      );
      if (installationByRid(target.rid)) await removeInstallation(target.rid);
      return new Response(null, { status: 204 });
    }
    if (method === "PUT" && rest.endsWith("/block-set")) {
      await requireWrite(rid);
      const entries = await list();
      const existing = entries.find(
        (entry) =>
          entry.namespaceRid === rid && entry.installationName === name,
      );
      const next = normalize(
        {
          ...payload,
          rid: undefined,
          installationRid: undefined,
          namespaceRid: rid,
          installationName: name,
        },
        existing,
      );
      if (existing) entries.splice(entries.indexOf(existing), 1, next);
      else entries.push(next);
      await kvSet(namespace, "installations", entries);
      return json(next);
    }
    return undefined;
  },
} satisfies Service;
