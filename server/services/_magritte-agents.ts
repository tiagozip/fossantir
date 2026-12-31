import { kvGet, kvWriter } from "../db";
import { currentUser } from "../lib/current-user";
import { json, type Ctx } from "../router";
import { connectedAgents } from "./on-prem-proxy";
import { me, resources, scheduleFlush } from "../lib/store";

export type Agent = {
	rid: string;
	name: string;
	host: string;
	createdAt: string;
	lastHeartbeat: string | null;
	disabled?: boolean | { disabledAt: string; disabledByUserId: string; explanation?: string };
	publicKey?: unknown;
	version?: unknown;
	plugins?: unknown;
	migration?: { status: string; parentRid?: string };
	identity?: string;
	createdBy?: string;
};
type Host = { agentId: string; lastHeartbeat: string; [key: string]: unknown };
const hosts = (await kvGet<Record<string, Host>>("magritte-coordinator", "bootvisor-hosts")) ?? {};
const saveHosts = kvWriter("magritte-coordinator", "bootvisor-hosts", () => hosts);
const identifiers = (value: any): string[] => Array.isArray(value) ? value : (value?.agentIds ?? value?.agentRids ?? value?.ids ?? []);
const missing = (id: string) => json({ errorCode: "NOT_FOUND", errorName: "Magritte:AgentNotFound", parameters: { agentId: id } }, { status: 404 });
const denied = () => json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied", parameters: {} }, { status: 403 });
export const canManageAgent = (agent: Agent | undefined) => {
	const user = currentUser();
	return user.isAdmin || (!!agent?.createdBy && agent.createdBy === user.id);
};
const detail = (agent: Agent) => {
	const { publicKey, identity, ...rest } = agent;
	const privileged = canManageAgent(agent);
	return {
		...rest,
		...(privileged ? { publicKey, identity } : {}),
		disabled: agent.disabled || undefined,
		agentId: agent.rid,
		agentRid: agent.rid,
		status: agent.disabled ? "DISABLED" : agent.lastHeartbeat ? "HEALTHY" : "UNKNOWN",
	};
};

export const handleAgentInfo = async (ctx: Pick<Ctx, "body" | "method">, parts: string[], agents: Agent[], saveAgents: () => Promise<unknown>) => {
	const [head, second, third, fourth] = parts;
	const { method } = ctx;
	if (head === "agent" && second === "migration" && third === "status" && parts.length === 3 && method === "GET")
		return json(Object.fromEntries(agents.filter((agent) => agent.migration).map((agent) => [agent.rid, agent.migration])));
	if (head === "agent" && second === "on-prem-proxy" && method === "GET") {
		const enabledRoute = third === "enabled" && parts.length === 3;
		const configRoute = third === "remote-config" && fourth === "v2" && parts.length === 4;
		if (!enabledRoute && !configRoute) return undefined;
		const activeIds = new Set(agents.filter(agent => !agent.disabled).map(agent => agent.rid));
		const connections = connectedAgents().filter(host => activeIds.has(host.agentId));
		const enabled = connections.length > 0;
		return json(enabledRoute ? enabled : { enabled, hosts: connections });
	}
	if (head === "agent" && second === "public-key" && parts.length === 2 && method === "PUT") {
		const req = (await ctx.body()) ?? {};
		const id = String(req.agentId ?? req.agentRid ?? "");
		const agent = agents.find((item) => item.rid === id);
		if (!agent) return missing(id);
		if (!canManageAgent(agent)) return denied();
		agent.publicKey = req.publicKey ?? req.key;
		await saveAgents();
		return json(detail(agent));
	}
	if (head === "agent" && second === "versions" && parts.length === 2 && method === "PUT") {
		const req = (await ctx.body()) ?? {};
		const id = String(req.agentId ?? req.agentRid ?? "");
		const agent = agents.find((item) => item.rid === id);
		if (!agent) return missing(id);
		if (!canManageAgent(agent)) return denied();
		agent.version = req.version ?? req.agentVersion;
		agent.plugins = req.plugins ?? req.pluginVersions;
		await saveAgents();
		return json(detail(agent));
	}
	if (head === "agent" && (parts.length === 1 || (second === "v2" && parts.length === 2)) && method === "POST") {
		const req = (await ctx.body()) ?? {};
		const item: Agent = {
			rid: `ri.magritte.main.agent.${crypto.randomUUID()}`,
			name: String(req.name ?? req.displayName ?? "agent"),
			host: String(req.host ?? req.hostname ?? "localhost"),
			createdAt: new Date().toISOString(),
			lastHeartbeat: null,
			identity: req.identity,
			createdBy: currentUser().id,
		};
		agents.push(item);
		await saveAgents();
		return json(item.rid);
	}
	if (head === "agent" && second && method === "PUT" && !third) {
		const agent = agents.find((item) => item.rid === second);
		if (!agent) return missing(second);
		if (!canManageAgent(agent)) return denied();
		const req = (await ctx.body()) ?? {};
		agent.name = String(req.name ?? req.displayName ?? agent.name);
		agent.host = String(req.host ?? req.hostname ?? agent.host);
		await saveAgents();
		return json(detail(agent));
	}
	if (head === "agent" && second && method === "DELETE" && !third) {
		const index = agents.findIndex((item) => item.rid === second);
		if (index < 0) return missing(second);
		if (!canManageAgent(agents[index])) return denied();
		agents.splice(index, 1);
		const resourceIndex = resources.findIndex((item) => item.rid === second);
		if (resourceIndex >= 0) {
			resources.splice(resourceIndex, 1);
			scheduleFlush();
		}
		delete hosts[second];
		await saveAgents();
		await saveHosts();
		return json({});
	}
	if (head === "agent" && second && parts.length === 3 && method === "POST" && (third === "disable" || third === "enable")) {
		const agent = agents.find((item) => item.rid === second);
		if (!agent) return missing(second);
		if (!canManageAgent(agent)) return denied();
		if (third === "disable") {
			const req = await ctx.body();
			agent.disabled = {
				disabledAt: new Date().toISOString(),
				disabledByUserId: currentUser().id,
				...(typeof req?.explanation === "string" ? { explanation: req.explanation } : {}),
			};
		} else delete agent.disabled;
		await saveAgents();
		return json(detail(agent));
	}
	if (head === "agent" && second && third === "migrate" && parts.length === 3 && method === "PUT") {
		const agent = agents.find((item) => item.rid === second);
		if (!agent) return missing(second);
		if (!canManageAgent(agent)) return denied();
		const req = (await ctx.body()) ?? {};
		const parentRid = req.parentRid ?? req.folderRid ?? null;
		const resource = resources.find((item) => item.rid === agent.rid);
		if (resource) resource.parent = parentRid;
		else resources.push({ rid: agent.rid, name: agent.name, type: "connection", parent: parentRid, createdBy: me.id, createdAt: agent.createdAt, updatedAt: new Date().toISOString(), description: "Magritte agent" });
		scheduleFlush();
		agent.migration = { status: "COMPLETED", parentRid: parentRid ?? undefined };
		await saveAgents();
		return json(detail(agent));
	}
	if (head !== "agents") return undefined;
	if (second === "rids" && method === "GET") return json(agents.filter((item) => !item.disabled).map((item) => item.rid));
	if (second === "metadata" && method === "POST") {
		const requested = identifiers(await ctx.body());
		return json(Object.fromEntries(agents.filter((item) => requested.includes(item.rid)).map((item) => [item.rid, detail(item)])));
	}
	if (second === "identity" && method === "POST") {
		const req = await ctx.body();
		const requested = identifiers(req);
		const readable = agents.filter((item) => canManageAgent(item));
		if (requested.length) return json(Object.fromEntries(readable.filter((item) => requested.includes(item.rid)).map((item) => [item.rid, item.identity ?? item.rid])));
		const id = req?.agentId ?? req?.agentRid;
		return json(readable.find((item) => item.rid === id)?.identity ?? null);
	}
	return undefined;
};

export const handleBootvisor = async (ctx: Pick<Ctx, "body" | "method">, parts: string[], agents: Agent[], saveAgents: () => Promise<unknown>) => {
	const [, second, third] = parts;
	if (second === "host" && third === "bulk" && ctx.method === "POST") {
		const requested = identifiers(await ctx.body());
		return json(Object.fromEntries(requested.filter((id) => hosts[id] && agents.some((agent) => agent.rid === id && canManageAgent(agent))).map((id) => [id, hosts[id]])));
	}
	if (second === "host" && third && ctx.method === "GET") {
		const stored = await kvGet<Record<string, Host>>("magritte-coordinator", "bootvisor-hosts");
		return json(agents.some((agent) => agent.rid === third && canManageAgent(agent)) ? stored?.[third] ?? null : null);
	}
	if ((second === "heartbeat" || second === "ping") && ctx.method === "POST") {
		const req = (await ctx.body()) ?? {};
		const id = String(req.agentId ?? req.agentRid ?? "");
		const agent = agents.find((item) => item.rid === id);
		if (!agent) return missing(id);
		const stamp = new Date().toISOString();
		hosts[id] = { ...hosts[id], ...req, agentId: id, lastHeartbeat: stamp };
		agent.lastHeartbeat = stamp;
		await saveHosts();
		await saveAgents();
		return json(hosts[id]);
	}
	return undefined;
};
