import { createHash } from "node:crypto";
import { kvGet, kvSet, pg, transaction } from "../db";
import { isRecord } from "../lib/ai-fde-store";
import { invalidArgument, resourceNotFound, conflict } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { byRid, resources, flush } from "../lib/store";
import { type Ctx, json, type Service } from "../router";
import engine from "./agent-engine";

type Commit = { definition: Record<string, unknown>; metadata: { hash: string; parents: string[]; message: string; author: string; timestamp: string } };
type Agent = { rid: string; commits: Record<string, Commit>; branches: Record<string, string>; published?: { agentDefinitionRid: string; agentDefinitionVersion: string; publishedCommitHash: string } };
const prefix = "/ai-fde/api/agent";
const namespace = "agent-builder";
const makeCommit = (definition: Record<string, unknown>, parents: string[], message: string): Commit => {
 const metadata = { parents, message, author: currentUser().id, timestamp: new Date().toISOString() };
 const hash = createHash("sha256").update(JSON.stringify({ definition, metadata, nonce: crypto.randomUUID() })).digest("hex");
 return { definition, metadata: { hash, ...metadata } };
};
const branchKey = (value: unknown) => {
 if (value === undefined || value === "main") return "main";
 if (!isRecord(value)) return undefined;
 if (value.type === "main") return "main";
 return value.type === "branch" && typeof value.branch === "string" ? value.branch : undefined;
};
const branchView = (agent: Agent, branch: string) => ({ data: { branch: { branch, headCommit: agent.branches[branch] }, headCommit: agent.commits[agent.branches[branch]] } });
const engineCall = async (ctx: Ctx, method: string, path: string, value: unknown) => {
 const response = await engine.handle({ ...ctx, method, path: `${engine.prefix}${path}`, body: async () => value });
 if (!response?.ok) throw new Error("Agent definition persistence failed");
 return response.json();
};

export default {
 name: "agent-builder",
 prefix,
 async handle(ctx) {
  const rest = ctx.path.slice(prefix.length);
  if (!rest && ctx.method === "PUT") {
   const input = await ctx.body();
   if (!isRecord(input) || typeof input.name !== "string" || !input.name.trim()) return invalidArgument();
   if (input.parentFolder && !byRid(String(input.parentFolder))) return resourceNotFound();
   const rid = `ri.agent-builder.main.agent.${crypto.randomUUID()}`;
   const commit = makeCommit({}, [], "Initial commit");
   const agent: Agent = { rid, commits: { [commit.metadata.hash]: commit }, branches: { main: commit.metadata.hash } };
   await kvSet(namespace, rid, agent);
   const timestamp = new Date().toISOString();
   resources.push({ rid, name: input.name, type: "aip-agent", parent: typeof input.parentFolder === "string" ? input.parentFolder : null, createdBy: currentUser().id, createdAt: timestamp, updatedAt: timestamp });
   await flush();
   return json({ agentMetadata: { storedAgentRid: rid, name: input.name }, ...branchView(agent, "main") });
  }
  const match = /^\/([^/]+)\/(branch|commit|publish)(?:\/([^/]+))?(?:\/(history|metadata|resources))?$/.exec(rest);
  if (!match) return undefined;
  const rid = decodeURIComponent(match[1]);
  return transaction(async () => {
   await pg`SELECT pg_advisory_xact_lock(hashtext(${namespace + rid}))`;
   const agent = await kvGet<Agent>(namespace, rid);
   if (!agent) return resourceNotFound();
   const input = ctx.method === "PUT" ? await ctx.body() : {};
   if (!isRecord(input)) return invalidArgument();
   const branch = branchKey(input.branch);
   if (ctx.method === "PUT" && !branch) return invalidArgument();
   if (match[2] === "branch" && ctx.method === "PUT" && !match[3]) {
    if (!agent.branches[branch as string]) return resourceNotFound();
    return json(branchView(agent, branch as string));
   }
   if (match[2] === "commit" && ctx.method === "PUT" && !match[3]) {
    if (!isRecord(input.agentFunction)) return invalidArgument();
    const head = agent.branches[branch as string];
    if (!head) return resourceNotFound();
    if (input.expectedHead !== undefined && input.expectedHead !== head) return conflict();
    const commit = makeCommit(input.agentFunction, [head], typeof input.message === "string" ? input.message : "");
    agent.commits[commit.metadata.hash] = commit;
    agent.branches[branch as string] = commit.metadata.hash;
    await kvSet(namespace, rid, agent);
    return json(branchView(agent, branch as string));
   }
   if (match[2] === "publish" && ctx.method === "PUT" && !match[3]) {
    const head = agent.branches[branch as string];
    if (!head) return resourceNotFound();
    if (input.expectedHead !== undefined && input.expectedHead !== head) return conflict();
    const commit = agent.commits[head];
    if (!Object.keys(commit.definition).length) return json({ type: "notPublishable", notPublishable: { result: { errors: ["Agent function is empty"] } } });
    const definition = agent.published ? { rid: agent.published.agentDefinitionRid } : await engineCall(ctx, "POST", "/definitions", { name: byRid(rid)?.name, sourceRid: rid });
    const version = `${Number(agent.published?.agentDefinitionVersion.split(".")[0] ?? 0) + 1}.0.0`;
    await engineCall(ctx, "POST", `/definitions/${definition.rid}/specs/${version}`, { spec: commit.definition });
    agent.published = { agentDefinitionRid: definition.rid, agentDefinitionVersion: version, publishedCommitHash: head };
    await kvSet(namespace, rid, agent);
    return json({ type: "success", success: { publishedAgent: agent.published } });
   }
   if (match[2] === "publish" && match[3] === "agentDefinition" && ctx.method === "GET") return agent.published ? json(agent.published) : resourceNotFound();
   if (match[2] !== "commit" || !match[3]) return undefined;
   const commit = agent.commits[match[3]];
   if (!commit) return resourceNotFound();
   if (ctx.method === "GET" && !match[4]) return json({ data: commit });
   if (ctx.method === "GET" && match[4] === "metadata") return json({ data: commit.metadata });
   if (ctx.method === "GET" && match[4] === "history") {
    const size = Number(ctx.url.searchParams.get("pageSize") ?? 100);
    const offset = Number(ctx.url.searchParams.get("pageToken") ?? 0);
    if (!Number.isSafeInteger(size) || size < 1 || !Number.isSafeInteger(offset) || offset < 0) return invalidArgument();
    const history: Commit["metadata"][] = [];
    let next: Commit | undefined = commit;
    while (next) { history.push(next.metadata); next = agent.commits[next.metadata.parents[0]]; }
    return json({ data: history.slice(offset, offset + size), nextPageToken: offset + size < history.length ? String(offset + size) : null });
   }
   if (ctx.method === "PUT" && match[4] === "resources") {
    const rids = new Set<string>();
    const visit = (value: unknown): void => {
     if (typeof value === "string" && value.startsWith("ri.") && byRid(value)) { rids.add(value); return; }
     if (Array.isArray(value)) { for (const entry of value) visit(entry); return; }
     if (isRecord(value)) for (const entry of Object.values(value)) visit(entry);
    };
    visit(commit.definition);
    return json({ resources: Object.fromEntries([...rids].map(id => [id, byRid(id)])) });
   }
   return undefined;
  });
 },
} satisfies Service;
