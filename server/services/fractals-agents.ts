import { kvGet, kvSet, migrate } from "../db";
import { invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";

type Data = Record<string, unknown>;
const namespace = "fractals-agents";
const object = (value: unknown): value is Data => !!value && typeof value === "object" && !Array.isArray(value);
const ridOf = (input: Data) => String(input.agentRid ?? input.rid ?? input.configurationRid ?? "");
const load = async (rid: string) => kvGet<Data>(namespace, rid);

const service: Service = {
	name: "fractals-agents",
	prefix: "/ai-fde/api/agents",
	handle: async ({ method, path, body }) => {
		const rest = path.slice("/ai-fde/api/agents".length);
		await migrate();
		if (method === "POST" && rest === "/register") {
			const input = await body();
			if (!object(input)) return invalidArgument();
			const rid = ridOf(input) || `ri.fractals.main.agent.${crypto.randomUUID()}`;
			const existing = await load(rid);
			if (existing && existing.ownerId !== currentUser().id && !currentUser().isAdmin) return permissionDenied();
			const configuration = object(input.configuration) ? input.configuration : input;
			const agent = { rid, configuration, ownerId: existing?.ownerId ?? currentUser().id, registeredAt: new Date().toISOString() };
			await kvSet(namespace, rid, agent);
			return json({ agent, agentRid: rid });
		}
		if (method === "PUT" && rest === "") {
			const input = await body();
			if (!object(input)) return invalidArgument();
			const rid = ridOf(input);
			const agent = rid ? await load(rid) : undefined;
			return agent ? json({ agent }) : resourceNotFound();
		}
		if (method === "POST" && rest === "/redirect-link") {
			const input = await body();
			if (!object(input)) return invalidArgument();
			const rid = ridOf(input);
			if (!rid || !(await load(rid))) return resourceNotFound();
			const target = `/ai-fde/api/agents/${encodeURIComponent(rid)}`;
			return json({ redirectLink: target, url: target });
		}
		const match = rest.match(/^\/([^/]+)$/);
		if (method === "GET" && match) {
			const agent = await load(decodeURIComponent(match[1]));
			return agent ? json({ agent }) : resourceNotFound();
		}
		return undefined;
	},
};

export default service;
