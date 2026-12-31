import { me, now } from "../lib/store";
import { json, type Service } from "../router";

type Site = {
  rid: string;
  name: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  description?: string;
};

const prefix = "/sites-service/api";
const sites = new Map<string, Site>();

const page = <T>(values: T[]) => ({ values, nextPageToken: null });

const notFound = (rid?: string) =>
  json(
    { errorCode: "NOT_FOUND", errorName: "Default:NotFound", errorInstanceId: crypto.randomUUID(), parameters: rid ? { rid } : {} },
    { status: 404 },
  );

const svc: Service = {
  name: "sites-service",
  prefix,
  handle: async ({ path, method, body }) => {
    const rest = path.slice(prefix.length).replace(/\/+$/, "");
    
    if (rest === "/sites") {
      if (method === "GET") return json(page([...sites.values()]));
      if (method === "POST") {
        const req = (await body()) ?? {};
        const id = crypto.randomUUID();
        const site: Site = {
          rid: `ri.sites.main.site.${id}`,
          name: req.name ?? "Untitled Site",
          createdBy: me.id,
          createdAt: now(),
          updatedAt: now(),
          description: req.description ?? "",
        };
        sites.set(site.rid, site);
        return json(site);
      }
      return notFound();
    }

    const deployments = rest.match(/^\/sites\/([^/]+)\/deployments$/);
    if (deployments) {
      if (method === "GET") {
        const rid = decodeURIComponent(deployments[1]);
        if (!sites.has(rid)) return notFound(rid);
        return json(page([]));
      }
      return notFound();
    }

    const siteMatch = rest.match(/^\/sites\/([^/]+)$/);
    if (siteMatch) {
      const rid = decodeURIComponent(siteMatch[1]);
      if (method === "GET") {
        const found = sites.get(rid);
        if (found) return json(found);
        return notFound(rid);
      }
      return notFound();
    }

    return notFound();
  },
};

export default svc;
