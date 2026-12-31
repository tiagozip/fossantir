import { kvGet, kvSet, migrate, pg } from "../db";
import { invalidArgument, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";

const prefix = "/ai-fde/api";
const sessionId = (input: unknown) => {
	if (typeof input === "string") return input;
	if (!input || typeof input !== "object") return undefined;
	const value = input as Record<string, unknown>;
	return typeof value.configSessionId === "string" ? value.configSessionId : typeof value.sessionId === "string" ? value.sessionId : typeof value.id === "string" ? value.id : undefined;
};

const owns = (session: { createdBy?: string }) => currentUser().isAdmin || session.createdBy === undefined || session.createdBy === currentUser().id;

export default {
	name: "helios", prefix,
	async handle({ path, method, body }) {
		const action = path.slice(prefix.length);
		if (action === "/revoked-versions" && method === "GET") {
			await migrate();
			const rows = await pg`select key from kv where namespace = 'helios-revoked-versions' order by key`;
			return json(rows.map((row) => row.key));
		}
		if (action === "/create-config-session" && method === "POST") {
			const input = await body();
			if (!input || typeof input !== "object" || Array.isArray(input)) return invalidArgument("Default:InvalidArgument", { argument: "request" });
			const id = sessionId(input) ?? crypto.randomUUID();
			const existing = await kvGet<{ createdBy?: string }>("helios-config-sessions", id);
			if (existing && !owns(existing)) return resourceNotFound("Default:NotFound", { configSessionId: id });
			const now = new Date().toISOString();
			const session = { ...(input as Record<string, unknown>), id, sessionId: id, configSessionId: id, createdBy: currentUser().id, createdAt: now, updatedAt: now, revision: 1 };
			await kvSet("helios-config-sessions", id, session);
			return json(session);
		}
		if (action === "/get-config-session" && method === "POST") {
			const input = await body();
			const id = sessionId(input);
			if (!id) return invalidArgument("Default:InvalidArgument", { argument: "configSessionId" });
			const session = await kvGet<{ createdBy?: string }>("helios-config-sessions", id);
			return session && owns(session) ? json(session) : resourceNotFound("Default:NotFound", { configSessionId: id });
		}
		return undefined;
	},
} satisfies Service;
