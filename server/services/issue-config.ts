import { kvGet, kvSet } from "../db";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";
import { findIssue } from "./issues";

type Config = Record<string, unknown> & {
  rid: string;
  supportTeamRid: string;
  enabled: boolean;
};
const namespace = "issue-config";
const configs = async () => (await kvGet<Config[]>(namespace, "support")) ?? [];
const record = (value: unknown) =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const forbidden = () =>
  json(
    {
      errorCode: "PERMISSION_DENIED",
      errorName: "Default:PermissionDenied",
      errorInstanceId: crypto.randomUUID(),
      parameters: {},
    },
    { status: 403 },
  );
const edits = (config: Config | undefined) => {
  const user = currentUser();
  if (user.isAdmin) return true;
  if (!config) return false;
  return (
    Array.isArray(config.editorIds) && config.editorIds.includes(user.id)
  );
};
const notFound = (key: string, value: string) =>
  json(
    {
      errorCode: "NOT_FOUND",
      errorName: "Default:NotFound",
      parameters: { [key]: value },
      errorInstanceId: crypto.randomUUID(),
    },
    { status: 404 },
  );
const resolve = async (issueRid: string) => {
  const issue = findIssue(issueRid);
  if (!issue) return undefined;
  const all = (await configs()).filter((config) => config.enabled);
  const selected =
    all.find(
      (config) =>
        config.supportTeamRid === issue.supportType ||
        (Array.isArray(config.organizationRids) &&
          config.organizationRids.some((rid) =>
            issue.associatedOrganizationRids.includes(String(rid)),
          )),
    ) ??
    all[0];
  return {
    issueRid,
    supportConfig: selected ?? null,
    supportTeamRid: selected?.supportTeamRid ?? issue.supportType ?? null,
    statusAutomation: selected?.statusAutomation ?? null,
  };
};

export default {
  name: "issue-config",
  prefix: "/issues/api",
  async handle({ path, method, body }: Parameters<Service["handle"]>[0]) {
    const rest = path.slice("/issues/api".length);
    if (!rest.startsWith("/config/")) return undefined;
    if (method === "GET" && rest === "/config/issue-creation-redirects") {
      const redirects = Object.fromEntries(
        (await configs())
          .filter(
            (config) =>
              config.enabled &&
              typeof config.issueCreationRedirect === "string",
          )
          .map((config) => [
            config.supportTeamRid,
            config.issueCreationRedirect,
          ]),
      );
      return json({ redirects, issueCreationRedirects: redirects });
    }
    if (method === "POST" && rest === "/config/permissions") {
      const input = record(await body());
      const userId = currentUser().id;
      const all = await configs();
      const requested = Array.isArray(input.configRids)
        ? input.configRids.map(String)
        : all.map((config) => config.rid);
      const permissions = Object.fromEntries(
        requested.map((rid) => {
          const config = all.find((entry) => entry.rid === rid);
          const editable = Boolean(config) && edits(config);
          return [
            rid,
            {
              canView: Boolean(config),
              canEdit: editable,
              canDelete: editable,
            },
          ];
        }),
      );
      return json({ userId, permissions, configs: permissions });
    }
    if (method === "PUT" && rest === "/config/support") {
      const input = record(await body());
      const all = await configs();
      const target = all.find(
        (config) => config.rid === String(input.rid ?? input.configRid ?? ""),
      );
      if (!edits(target)) return forbidden();
      const created: Config = {
        ...input,
        rid: String(
          input.rid ??
            input.configRid ??
            `ri.issues.main.support-config.${crypto.randomUUID()}`,
        ),
        supportTeamRid: String(
          input.supportTeamRid ?? input.teamRid ?? "default",
        ),
        enabled: input.enabled !== false,
      };
      const index = all.findIndex((config) => config.rid === created.rid);
      if (index < 0) all.push(created);
      else all[index] = created;
      await kvSet(namespace, "support", all);
      return json(created);
    }
    const update = rest.match(/^\/config\/support\/([^/]+)$/);
    if (method === "PUT" && update) {
      const rid = decodeURIComponent(update[1]);
      const all = await configs();
      const index = all.findIndex((config) => config.rid === rid);
      if (index < 0) return notFound("configRid", rid);
      if (!edits(all[index])) return forbidden();
      all[index] = { ...all[index], ...record(await body()), rid };
      await kvSet(namespace, "support", all);
      return json(all[index]);
    }
    if (method === "POST" && rest === "/config/support/all") {
      const input = record(await body());
      const wanted = Array.isArray(input.configRids)
        ? input.configRids.map(String)
        : undefined;
      const all = (await configs()).filter(
        (config) =>
          (wanted === undefined || wanted.includes(config.rid)) &&
          (input.enabled === undefined || config.enabled === input.enabled),
      );
      const offset = Math.max(0, Math.trunc(Number(input.pageToken)) || 0);
      const size = Math.min(500, Math.max(1, Math.trunc(Number(input.pageSize)) || 50));
      const values = all.slice(offset, offset + size);
      return json({
        values,
        supportConfigs: values,
        nextPageToken: offset + size < all.length ? String(offset + size) : null,
      });
    }
    if (method === "POST" && rest === "/config/support-teams-for-user") {
      const userId = currentUser().id;
      const all = (await configs()).filter(
        (config) =>
          config.enabled &&
          (!Array.isArray(config.memberIds) ||
            config.memberIds.includes(userId)),
      );
      return json({
        userId,
        values: all.map((config) => ({
          supportTeamRid: config.supportTeamRid,
          configRid: config.rid,
          settings: config,
        })),
        supportTeams: all.map((config) => config.supportTeamRid),
      });
    }
    const issue = rest.match(/^\/config\/(configV2|config)\/([^/]+)$/);
    if (method === "GET" && issue) {
      const issueRid = decodeURIComponent(issue[2]);
      const result = await resolve(issueRid);
      return result
        ? json(issue[1] === "configV2" ? { ...result, version: 2 } : result)
        : notFound("issueRid", issueRid);
    }
    if (
      method === "PUT" &&
      rest === "/config/update-support-team-status-automation"
    ) {
      const input = record(await body());
      const rid = String(input.configRid ?? input.rid ?? "");
      const teamRid = String(input.supportTeamRid ?? input.teamRid ?? "");
      const all = await configs();
      const selected = rid
        ? all.find((config) => config.rid === rid)
        : all.find((config) => config.supportTeamRid === teamRid);
      if (!selected) return notFound("configRid", rid || teamRid);
      if (!edits(selected)) return forbidden();
      selected.statusAutomation =
        input.statusAutomation ?? input.statusAutomationConfig ?? input;
      await kvSet(namespace, "support", all);
      return json(selected);
    }
    return undefined;
  },
} satisfies Service;
