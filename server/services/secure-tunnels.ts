import { createHash, randomBytes } from "node:crypto";
import { kvGet, kvSet, pg } from "../db";
import { endpointNotFound, invalidArgument, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { type Ctx, json } from "../router";

type Item = Record<string, unknown> & { rid: string; createdAt: string; updatedAt: string };
const base = "/secure-tunnels";
const owner = () => currentUser().id;
const key = (kind: string, rid: string) => `${owner()}:${kind}:${rid}`;
const index = (kind: string) => `${owner()}:${kind}:index`;
const load = (kind: string, rid: string) => kvGet<Item>("secure-tunnels", key(kind, rid));
const save = (kind: string, value: Item) => kvSet("secure-tunnels", key(kind, value.rid), value);
const list = async (kind: string) => {
	const ids = (await kvGet<string[]>("secure-tunnels", index(kind))) ?? [];
	const values = await Promise.all(ids.map((id) => load(kind, id)));
	return values.filter((value): value is Item => !!value);
};
const create = async (kind: string, body: Record<string, unknown>) => {
	const rid = `ri.secure-tunnels.main.${kind}.${crypto.randomUUID()}`;
	const stamp = new Date().toISOString();
	const value: Item = { ...body, rid, createdAt: stamp, updatedAt: stamp };
	await save(kind, value);
	await kvSet("secure-tunnels", index(kind), [...(await list(kind)).map((item) => item.rid), rid]);
	return json(value);
};
const rids = (body: Record<string, unknown>, kind: string): string[] => {
	const ids = body[`${kind}Rids`] ?? body.rids ?? body.ids;
	return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
};
const bulk = async (kind: string, body: Record<string, unknown>) => {
	const items = await Promise.all(rids(body, kind).map(async (rid) => [rid, await load(kind, rid)] as const));
	return json({ [`${kind}s`]: Object.fromEntries(items.filter(([, value]) => value)) });
};
const patch = async (kind: string, body: Record<string, unknown>) => {
	const rid = String(body[`${kind}Rid`] ?? body.rid ?? "");
	const existing = await load(kind, rid);
	if (!existing) return resourceNotFound("Default:NotFound", { rid });
	const changes = body.patch ?? body[`${kind}Patch`] ?? body;
	if (!changes || typeof changes !== "object" || Array.isArray(changes)) return invalidArgument();
	const value = { ...existing, ...changes, rid, updatedAt: new Date().toISOString() };
	await save(kind, value);
	return json(value);
};
const remove = async (kind: string, body: Record<string, unknown>) => {
	const ids = rids(body, kind);
	const rid = String(body[`${kind}Rid`] ?? body.rid ?? "");
	const doomed = ids.length ? ids : rid ? [rid] : [];
	if (!doomed.length) return invalidArgument();
	const previous = await list(kind);
	const remaining = previous.filter((item) => !doomed.includes(item.rid));
	await Promise.all(doomed.map((id) => pg`delete from kv where namespace = 'secure-tunnels' and key = ${key(kind, id)}`));
	await kvSet("secure-tunnels", index(kind), remaining.map((item) => item.rid));
	return json({ deleted: previous.filter((item) => doomed.includes(item.rid)).map((item) => item.rid) });
};

type AgentLink = { agentId: string; nodeRid: string; clusterRid: string };

export const handleTunnelAgent = async (ctx: Pick<Ctx, "body" | "method">, rest: string, agents: { rid: string }[]) => {
	const agent = /^\/secure-tunnels\/agent\/([^/]+)(\/connect)?$/.exec(rest);
	const namespace = `secure-tunnel-agent:${owner()}`;
	if (agent) {
		const agentId = decodeURIComponent(agent[1]);
		if (!agents.some((item) => item.rid === agentId)) return resourceNotFound("Magritte:AgentNotFound", { agentRid: agentId });
		if (agent[2] && ctx.method === "POST") {
			const body = await ctx.body();
			if (typeof body?.nodeRid !== "string" || typeof body?.clusterRid !== "string") return invalidArgument();
			const node = await load("node", body.nodeRid);
			if (!node || node.clusterRid !== body.clusterRid) return resourceNotFound("SecureTunnelAgent:NodeNotFound", { nodeRid: body.nodeRid });
			const link = { agentId, nodeRid: node.rid, clusterRid: body.clusterRid };
			await kvSet(namespace, agentId, link);
			return json(link);
		}
		if (agent[2]) return undefined;
		if (ctx.method === "GET") {
			const link = await kvGet<AgentLink>(namespace, agentId);
			return link && await load("node", link.nodeRid) ? json(link) : resourceNotFound("SecureTunnelAgent:AgentNotConnected", { agentId });
		}
		if (ctx.method === "DELETE") {
			const removed = await pg`delete from kv where namespace = ${namespace} and key = ${agentId} returning key`;
			return removed.length ? new Response(null, { status: 204 }) : resourceNotFound("SecureTunnelAgent:AgentNotConnected", { agentId });
		}
	}
	const node = /^\/secure-tunnels\/node\/([^/]+)\/agents$/.exec(rest);
	if (!node || ctx.method !== "GET") return undefined;
	const nodeRid = decodeURIComponent(node[1]);
	if (!(await load("node", nodeRid))) return resourceNotFound("SecureTunnelAgent:NodeNotFound", { nodeRid });
	const rows = await pg`select value from kv where namespace = ${namespace} and value->>'nodeRid' = ${nodeRid} order by key`;
	const ids = new Set(agents.map((item) => item.rid));
	return json({ agents: rows.map((row) => row.value as AgentLink).filter((link) => ids.has(link.agentId)) });
};

export const handleSecureTunnels = async (ctx: Ctx) => {
	const path = ctx.path.slice("/ai-fde/api".length);
	if (!path.startsWith(base)) return undefined;
	const action = path.slice(base.length);
	if (action === "/token/refresh" && ctx.method === "GET") {
		const tokens = await list("token");
		const rid = ctx.url.searchParams.get("tokenRid");
		const token = rid ? tokens.find((entry) => entry.rid === rid) : tokens.at(-1);
		if (!token) return resourceNotFound();
		const replacement = randomBytes(32).toString("base64url");
		await save("token", { ...token, secretHash: createHash("sha256").update(replacement).digest("hex"), updatedAt: new Date().toISOString() });
		return json({ tokenRid: token.rid, token: replacement });
	}
	const raw = await ctx.body();
	const body: Record<string, unknown> = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
	if (action === "/token" && ctx.method === "POST") {
		const secret = randomBytes(32).toString("base64url");
		const response = await create("token", { ...body, secretHash: createHash("sha256").update(secret).digest("hex") });
		const token = await response.json();
		return json({ tokenRid: token.rid, token: secret });
	}
	if (action === "/token/revoke" && ctx.method === "POST") return remove("token", { ...body, tokenRids: body.tokenRids ?? body.rids ?? (body.tokenRid ? [body.tokenRid] : []) });
	if (action === "/v2/cluster" && ctx.method === "POST") return create("cluster", body);
	if (action === "/v2/node" && ctx.method === "POST") {
		const clusterRid = String(body.clusterRid ?? "");
		if (!clusterRid || !(await load("cluster", clusterRid))) return resourceNotFound("Default:NotFound", { clusterRid });
		return create("node", body);
	}
	for (const kind of ["cluster", "node"]) {
		if (action === `/v2/${kind}/patch` && ctx.method === "POST") return patch(kind, body);
		if (action === `/${kind}/bulk-get` && ctx.method === "POST") return bulk(kind, body);
		if (action === `/${kind}/delete` && ctx.method === "POST") {
			const response = await remove(kind, body);
			if (response.ok && kind === "cluster") {
				const deleted = (await response.clone().json()).deleted as string[];
				const nodes = (await list("node")).filter((node) => deleted.includes(String(node.clusterRid)));
				if (nodes.length) await remove("node", { nodeRids: nodes.map((node) => node.rid) });
			}
			return response;
		}
	}
	if (action === "/cluster/list" && ctx.method === "POST") {
		const clusters = await list("cluster");
		const filtered = clusters.filter((cluster) => !body.environmentId || cluster.environmentId === body.environmentId);
		const offset = Math.max(0, Number(body.pageToken) || 0);
		const size = Math.max(1, Math.min(100, Number(body.pageSize) || 50));
		return json({ clusters: filtered.slice(offset, offset + size), nextPageToken: offset + size < filtered.length ? String(offset + size) : null });
	}
	return endpointNotFound("SecureTunnelsService", ctx.method, ctx.path);
};
