import { kvGet, kvSet, migrate, pg } from "../db";
import { endpointNotFound, invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { byRid } from "../lib/store";
import { type Ctx, json } from "../router";

type Connection = { enrollmentRid: string; hostUri: string; spaceId: string; environmentId?: string; config?: Record<string, unknown> };
const fields = (value: unknown): Record<string, unknown> =>
	value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const text = (value: unknown) => typeof value === "string" ? value.trim() : "";
const key = (enrollment: string, host: string, space: string) => JSON.stringify([enrollment, host, space]);
const list = async (namespace: string, enrollment?: string): Promise<Connection[]> => {
	await migrate();
	const rows = await pg`select value from kv where namespace = ${namespace} and (${enrollment ?? null}::text is null or value->>'enrollmentRid' = ${enrollment ?? null}) order by key`;
	return rows.map((row) => row.value as Connection);
};

const connection = async (ctx: Ctx, namespace: string, enrollment: string, action: string) => {
	const body = fields(await ctx.body());
	const { method, url } = ctx;
	if (method === "POST" && (action === "list" || (namespace === "space-unprivileged" && !action)))
		return json({ connections: await list(namespace, enrollment) });
	const hostUri = text(url.searchParams.get("hostUri") ?? body.hostUri);
	const spaceId = text(url.searchParams.get("spaceId") ?? body.spaceId);
	if (!hostUri || !spaceId) return invalidArgument();
	const id = key(enrollment, hostUri, spaceId);
	const existing = await kvGet<Connection>(namespace, id);
	if (!action && method === "PUT") {
		const value: Connection = { enrollmentRid: enrollment, hostUri, spaceId, environmentId: text(body.environmentId) || existing?.environmentId, config: fields(body.config ?? existing?.config) };
		await kvSet(namespace, id, value);
		return json(value);
	}
	if (!existing) return resourceNotFound();
	if (action === "view" && method === "POST") return json(existing);
	if (!action && method === "DELETE") {
		await pg`delete from kv where namespace = ${namespace} and key = ${id}`;
		return new Response(null, { status: 204 });
	}
	if (action === "config" && method === "PUT") {
		const value = { ...existing, config: { ...existing.config, ...fields(body.config) } };
		await kvSet(namespace, id, value);
		return json(value);
	}
	if (action === "environment-id" && method === "POST") {
		const environmentId = text(body.environmentId);
		if (!environmentId) return invalidArgument();
		const value = { ...existing, environmentId };
		await kvSet(namespace, id, value);
		return json(value);
	}
	return endpointNotFound("SecureDevelopmentSpaceService", method, ctx.path);
};

export const handleSecureDevelopmentSpace = async (ctx: Ctx) => {
	const path = ctx.path.slice("/ai-fde/api".length);
	const { method } = ctx;
	const status = /^\/spaces\/status\/(namespace|project)\/([^/]+)$/.exec(path);
	if (status && method === "GET") {
		const resource = byRid(status[2]);
		if (!resource || resource.type !== (status[1] === "project" ? "compass-project" : "compass-folder")) return resourceNotFound();
		const scope = status[1] === "project" ? resource.parent : resource.rid;
		const binding = (await list("space-unprivileged")).find((item) => item.spaceId === scope);
		return json({ rid: resource.rid, status: binding ? "CONNECTED" : "UNMANAGED", environmentId: binding?.environmentId });
	}
	if (!currentUser().isAdmin) return permissionDenied();
	if (["/spaces/authorize-project-release", "/spaces/authorize-project-release-v2", "/spaces/authorize-download"].includes(path) || /^\/spaces\/connection\/[^/]+\/authorize-download$/.test(path)) {
		if (method !== "POST") return endpointNotFound("SecureDevelopmentSpaceService", method, ctx.path);
		const body = fields(await ctx.body());
		const publishing = path.includes("project-release");
		const projectRid = text(body.projectRid);
		if (publishing && !projectRid) return invalidArgument();
		const project = projectRid ? byRid(projectRid) : undefined;
		if (projectRid && (!project || project.type !== "compass-project")) return resourceNotFound();
		const enrollment = /^\/spaces\/connection\/([^/]+)\//.exec(path)?.[1] ?? text(body.enrollmentRid);
		const connections = [...await list("space-unprivileged", enrollment || undefined), ...await list("space-apollo", enrollment || undefined)];
		const hostUri = text(body.hostUri);
		const spaceId = text(body.spaceId) || project?.parent;
		if (!hostUri || !spaceId) return invalidArgument();
		const matching = connections.filter((item) => item.hostUri === hostUri && item.spaceId === spaceId);
		if (!matching.length) return json({ authorized: false, reason: "CONNECTION_NOT_FOUND" });
		if (!publishing && !matching.some((item) => item.config?.downloadsEnabled !== false))
			return json({ authorized: false, reason: "DOWNLOADS_DISABLED" });
		const marketplaceRid = text(body.marketplaceRid);
		if (publishing && (!marketplaceRid || !(await kvGet("space-publishing", marketplaceRid))))
			return json({ authorized: false, reason: "MARKETPLACE_NOT_WHITELISTED" });
		return json({ authorized: true, reason: "AUTHORIZED" });
	}
	if (path === "/spaces/apollo-connections/list" && method === "POST")
		return json({ connections: await list("space-apollo") });
	if (path === "/spaces/connection/all" && method === "PUT")
		return json({ connections: await list("space-unprivileged") });
	if (path === "/spaces/connection/by-environment" && method === "POST") {
		const environmentId = text(fields(await ctx.body()).environmentId);
		if (!environmentId) return invalidArgument();
		const matches = (await list("space-unprivileged")).filter((item) => item.environmentId === environmentId);
		return json({ enrollmentRids: [...new Set(matches.map((item) => item.enrollmentRid))] });
	}
	if (path === "/spaces/publish/whitelist") {
		const marketplaceRid = text(fields(await ctx.body()).marketplaceRid);
		if (method === "POST") {
			await migrate();
			const rows = await pg`select key from kv where namespace = 'space-publishing' order by key`;
			return json({ marketplaceRids: rows.map((row) => row.key) });
		}
		if (!marketplaceRid) return invalidArgument();
		if (method === "PUT") {
			await kvSet("space-publishing", marketplaceRid, { marketplaceRid });
			return new Response(null, { status: 204 });
		}
		if (method === "DELETE") {
			await migrate();
			await pg`delete from kv where namespace = 'space-publishing' and key = ${marketplaceRid}`;
			return new Response(null, { status: 204 });
		}
	}
	const apollo = /^\/spaces\/enrollments\/([^/]+)\/apollo-connections(?:\/(config|list|view))?$/.exec(path);
	if (apollo) return connection(ctx, "space-apollo", apollo[1], apollo[2] ?? "");
	const unprivileged = /^\/spaces\/connection\/([^/]+)(?:\/(environment-id|view))?$/.exec(path);
	if (unprivileged) return connection(ctx, "space-unprivileged", unprivileged[1], unprivileged[2] ?? "");
	return endpointNotFound("SecureDevelopmentSpaceService", method, ctx.path);
};
