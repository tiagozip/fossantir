import { existsSync, readdirSync } from "fs";
import { join } from "path";
import { AccessDeniedError, checkRequest, claimCreated, deniedResponse, filterResponse, operationFor, READ } from "./lib/access";
import { MarkingAccessError } from "./lib/markings-enforce";
import { homePathOf } from "./lib/client-addresses";
import { completeErrorEnvelope, isEndpointMiss } from "./lib/conjure";

export type Ctx = {
  req: Request;
  url: URL;
  path: string;
  method: string;
  body: () => Promise<any>;
};

export type Handler = (ctx: Ctx) => Promise<Response | undefined> | Response | undefined;

export type Service = {
  name: string;
  prefix: string;
  handle: Handler;
};

const DIR = join(import.meta.dir, "services");

const SERVICE_FIELDS = ["name", "prefix", "handle"] as const;

const isServiceLike = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.prefix === "string" ||
    typeof record.handle === "function" ||
    (typeof record.name === "string" && "prefix" in record)
  );
};

export const json = (data: unknown, init: ResponseInit | number = {}) => {
  const base = typeof init === "number" ? { status: init } : init;
  const { body, status } = completeErrorEnvelope(data, base.status);
  return new Response(JSON.stringify(body), {
    ...base,
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...(base.headers ?? {}) },
  });
};

const missingServiceFields = (value: Record<string, unknown>) =>
  SERVICE_FIELDS.filter((field) =>
    field === "handle"
      ? typeof value.handle !== "function"
      : typeof value[field] !== "string" || value[field] === "",
  );

export const collectServices = (
  file: string,
  mod: Record<string, unknown>,
  onSkip: (message: string) => void = (m) => console.error(m),
): Service[] => {
  const found: Service[] = [];
  for (const [name, exported] of Object.entries(mod)) {
    if (!isServiceLike(exported)) continue;
    const missing = missingServiceFields(exported);
    if (missing.length) {
      onSkip(
        `[router] ${file} export ${name} looks like a service but is missing ${missing.join(", ")}; skipped`,
      );
      continue;
    }
    found.push(exported as unknown as Service);
  }
  return found;
};

const services: Service[] = [];

export const loadServices = async () => {
  services.length = 0;
  if (!existsSync(DIR)) return services;
  if (process.env.FOSSANTIR_OP_TRACE && !(globalThis as { __opTraceWrap?: unknown }).__opTraceWrap)
    await import(join(import.meta.dir, "../scripts/operations/trace-preload.ts"));
  for (const f of readdirSync(DIR).sort()) {
    if (!f.endsWith(".ts") || f.startsWith("_") || f.endsWith(".test.ts")) continue;
    try {
      const mod = await import(join(DIR, f));
      for (const svc of collectServices(f, mod)) {
        if (!services.includes(svc)) services.push(svc);
      }
    } catch (e) {
      console.error(`[router] skip ${f}: ${(e as Error).message}`);
    }
  }
  services.sort((a, b) => b.prefix.length - a.prefix.length);
  return services;
};

const servicesAt = (path: string) =>
  services.filter((svc) => path === svc.prefix || path.startsWith(`${svc.prefix}/`));

export const dispatch = async (req: Request, url: URL, path: string) => {
  const method = req.method.toUpperCase();
  let cached: Promise<any> | undefined;
  const ctx: Ctx = {
    req,
    url,
    path,
    method,
    body: () => {
      cached ??= req.json().catch((error) => {
        if (error instanceof AccessDeniedError) throw error;
        return {};
      });
      return cached;
    },
  };
  const owners = servicesAt(path).map((svc) => ({ svc, ctx }));
  const home = homePathOf(method, path);
  if (!owners.length && !home) return undefined;
  const { rids, refused } = await checkRequest(req, url, path);
  if (refused) return refused;
  const homeUrl = new URL(url);
  if (home) homeUrl.pathname = home;
  const atHome = home ? await checkRequest(req, homeUrl, home) : undefined;
  const candidates = [
    ...owners,
    ...(home ? servicesAt(home).map((svc) => ({ svc, ctx: { ...ctx, url: homeUrl, path: home } })) : []),
  ];
  let miss: Response | undefined;
  for (const { svc, ctx: request } of candidates) {
    if (request !== ctx && atHome?.refused) return atHome.refused;
    const r = await guardedHandle(svc, request);
    if (!r) continue;
    if (isEndpointMiss(r)) {
      miss ??= r;
      continue;
    }
    if (method === "POST" || method === "PUT") await claimCreated({ rids }, r);
    return method === "GET" || method === "POST" || operationFor(method, request.path) === READ ? filterResponse(r) : r;
  }
  return miss;
};

const guardedHandle = async (svc: Service, ctx: Ctx) => {
  try {
    return await svc.handle(ctx);
  } catch (error) {
    if (error instanceof AccessDeniedError) return deniedResponse(error.decision);
    if (error instanceof MarkingAccessError)
      return deniedResponse({ allowed: false, resource: "", operation: "", reason: "markings", missing: error.missing });
    throw error;
  }
};

export const serviceCount = () => services.length;
