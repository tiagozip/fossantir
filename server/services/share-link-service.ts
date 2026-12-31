import { kvGet, kvWriter } from "../db";
import { readabilityFor } from "../lib/access";
import { currentUser } from "../lib/current-user";
import { byRid, me } from "../lib/store";
import { json, type Service } from "../router";

const safeForwardingPath = (path: string) =>
  path === "" || (path.startsWith("/") && !path.startsWith("//") && !path.startsWith("/\\"));

const PREFIX = "/shares/api";
const APP_PREFIX = "/shares";
const LINKS = "/shares/links";

type CompassShareLink = {
	enabled: boolean;
	forwardingPath: string;
	grants: string[];
	owner: string;
	resource: string;
};

type ShareLink = {
	linkId: string;
	rid: string;
	createdAt: string;
	createdBy: string;
	compassShareLink: CompassShareLink;
};

const links = new Map<string, ShareLink>(
	((await kvGet<ShareLink[]>("share-link-service", "links")) ?? []).map(
		(link) => [link.linkId, link],
	),
);

const save = kvWriter("share-link-service", "links", () => [...links.values()]);

const view = (link: ShareLink, origin: string) => ({ ...link, url: `${origin}${LINKS}/${link.linkId}` });

const findByResource = (resource: string) => [...links.values()].find((l) => l.compassShareLink.resource === resource);

const parseShareLink = (input: Partial<CompassShareLink> | undefined, resource: string): CompassShareLink | undefined => {
  if (typeof input?.forwardingPath !== "string" || !safeForwardingPath(input.forwardingPath)) return undefined;
  return {
    enabled: input.enabled !== false,
    forwardingPath: input.forwardingPath,
    grants: Array.isArray(input.grants) ? input.grants.filter((g): g is string => typeof g === "string") : [],
    owner: typeof input.owner === "string" ? input.owner : me.id,
    resource,
  };
};

const fail = (status: number, errorCode: string, errorName: string, parameters: Record<string, unknown> = {}) =>
  json({ errorCode, errorName, errorInstanceId: crypto.randomUUID(), parameters }, { status });

const canManage = (link: ShareLink) => {
  const user = currentUser();
  return user.isAdmin || link.createdBy === user.id || link.compassShareLink.owner === user.id;
};

const svc: Service = {
  name: "shareLinkServiceApi",
  prefix: PREFIX,
  handle: async ({ path, method, body, url }) => {
    const rest = path.slice(PREFIX.length);

    if (rest === LINKS && method === "GET") {
      const resource = url.searchParams.get("resource");
      const readable = await readabilityFor();
      const values = [...links.values()].filter((l) => (!resource || l.compassShareLink.resource === resource) && readable(l.compassShareLink.resource));
      return json({ values: values.map((l) => view(l, url.origin)), nextPageToken: null });
    }

    const hasShare = rest.match(/^\/shares\/links\/hasShareLink\/([^/]+)$/);
    if (method === "POST" && hasShare) {
      const existing = findByResource(hasShare[1]);
      return json(existing ? view(existing, url.origin) : null);
    }

    const item = rest.match(/^\/shares\/links\/([^/]+)$/);
    if (!item) return undefined;
    const id = item[1];

    if (method === "POST") {
      const resource = byRid(id);
      if (!resource) return fail(404, "NOT_FOUND", "Default:NotFound", { resourceRid: id });
      const existing = findByResource(id);
      if (existing) return json(view(existing, url.origin));
      const compassShareLink = parseShareLink(await body(), id);
      if (!compassShareLink) return fail(400, "INVALID_ARGUMENT", "Default:InvalidArgument", { field: "forwardingPath" });
      const linkId = crypto.randomUUID();
      const link: ShareLink = {
        linkId,
        rid: `ri.shares.main.link.${linkId}`,
        createdAt: new Date().toISOString(),
        createdBy: me.id,
        compassShareLink,
      };
      links.set(linkId, link);
      await save();
      return json(view(link, url.origin));
    }

    const link = links.get(id);
    if (!link) return fail(404, "NOT_FOUND", "ShareLink:LinkNotFound", { linkId: id });

    if (method === "PUT") {
      if (!canManage(link)) return fail(403, "PERMISSION_DENIED", "Default:PermissionDenied", { linkId: id });
      const compassShareLink = parseShareLink(await body(), link.compassShareLink.resource);
      if (!compassShareLink) return fail(400, "INVALID_ARGUMENT", "Default:InvalidArgument", { field: "forwardingPath" });
      link.compassShareLink = compassShareLink;
      await save();
      return json(view(link, url.origin));
    }

    if (method === "GET") {
      if (!link.compassShareLink.enabled) return fail(403, "PERMISSION_DENIED", "ShareLink:LinkDisabled", { linkId: id });
      return json(view(link, url.origin));
    }

    return undefined;
  },
};

export const shareLinkApp: Service = {
  name: "shareLinkServiceApp",
  prefix: APP_PREFIX,
  handle: ({ path, method, url }) => {
    const match = path.match(/^\/shares\/links\/([^/]+)$/);
    if (!match || method !== "GET") return undefined;
    const link = links.get(decodeURIComponent(match[1]));
    if (!link) return fail(404, "NOT_FOUND", "ShareLink:LinkNotFound", { linkId: match[1] });
    if (!link.compassShareLink.enabled)
      return fail(403, "PERMISSION_DENIED", "ShareLink:LinkDisabled", { linkId: link.linkId });
    const forwardingPath = link.compassShareLink.forwardingPath;
    const target = forwardingPath && safeForwardingPath(forwardingPath)
      ? forwardingPath
      : `/workspace/compass/view/${link.compassShareLink.resource}`;
    return Response.redirect(`${url.origin}${target}`, 302);
  },
};

export default svc;
