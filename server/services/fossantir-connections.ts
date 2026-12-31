import { existsSync, realpathSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";
import { putCredential } from "../lib/credentials";
import { currentUser } from "../lib/current-user";
import { checkRateLimit } from "../lib/rate-limit";
import { registerVirtualDataset } from "../lib/sources";
import {
	type Connection,
	type ConnectionType,
	connections,
	datasetSources,
	flush,
	resources,
} from "../lib/store";
import { userConnectionPathPrefixes } from "../lib/workspace-settings-store";
import { closeConnection, isSecretRef } from "../query/connections";
import {
	describeTable,
	listSchemas,
	listTables,
	testConnection,
} from "../query/introspect";
import { AccessDeniedError, assertAccess, claim, claimOf, READ, WRITE } from "../lib/access";
import { json, type Service } from "../router";
import { trashedRids } from "./compass";

const prefix = "/fossantir/api/connections";
const types: ConnectionType[] = [
	"clickhouse",
	"postgres",
	"sqlite",
	"duckdb",
	"files",
];

class Invalid extends Error {
	constructor(
		message: string,
		readonly status = 400,
	) {
		super(message);
	}
}

const string = (value: unknown) =>
	typeof value === "string" ? value.trim() : "";

const canonicalPath = (target: string) => {
	const resolved = resolve(target);
	if (existsSync(resolved)) return realpathSync(resolved);
	const parent = dirname(resolved);
	if (existsSync(parent))
		return resolve(realpathSync(parent), resolved.slice(parent.length + 1));
	return resolved;
};

export const enforceConnectionPathLimit = (
	rawPath: string,
	userId = currentUser().id,
) => {
	if (!rawPath || rawPath.includes("\0") || !rawPath.startsWith("/"))
		throw new Invalid("path must be an absolute path");
	const target = canonicalPath(rawPath);
	const prefixes = userConnectionPathPrefixes(userId);
	if (prefixes === null) return resolve(rawPath);
	const allowed = prefixes
		.filter((prefix) => prefix.startsWith("/"))
		.map((prefix) => canonicalPath(prefix));
	const permitted = allowed.some(
		(root) =>
			root === "/" || target === root || target.startsWith(`${root}${sep}`),
	);
	if (!permitted)
		throw new Invalid(
			`path ${rawPath} is outside your allowed connection directories (${prefixes.join(", ") || "none"})`,
			403,
		);
	return resolve(rawPath);
};

const cleanConfig = (type: ConnectionType, input: Record<string, unknown>) => {
	const url = string(input.url);
	const path = string(input.path);
	if (type === "clickhouse" || type === "postgres") {
		const allowed =
			type === "clickhouse"
				? ["http:", "https:"]
				: ["postgres:", "postgresql:"];
		const parsed = (() => {
			try {
				return new URL(url);
			} catch {
				throw new Invalid(
					`${type} needs a url like ${type === "clickhouse" ? "http://host:8123" : "postgres://user@host:5432/db"}`,
				);
			}
		})();
		if (!allowed.includes(parsed.protocol))
			throw new Invalid(`${type} url must start with ${allowed[0]}//`);
		if (parsed.password)
			throw new Invalid(
				"put the password in a secret reference, not in the url",
			);
		if (type === "postgres") return { url };
		return {
			url,
			user: string(input.user) || "default",
			...(string(input.database) ? { database: string(input.database) } : {}),
		};
	}
	if (type === "sqlite") {
		if (!path.startsWith("/"))
			throw new Invalid("sqlite needs an absolute file path");
		return { path: enforceConnectionPathLimit(path) };
	}
	if (type === "duckdb") {
		if (path && !path.startsWith("/"))
			throw new Invalid("duckdb path must be absolute, or empty for in-memory");
		return path ? { path: enforceConnectionPathLimit(path) } : {};
	}
	const root = string(input.root);
	if (!root.startsWith("/"))
		throw new Invalid("files needs an absolute root directory");
	return { root: enforceConnectionPathLimit(root) };
};

const cleanSecret = (type: ConnectionType, value: unknown) => {
	const ref = string(value);
	if (!ref || type === "sqlite" || type === "duckdb" || type === "files")
		return null;
	if (!isSecretRef(ref))
		throw new Invalid(
			"secrets are references only: env:NAME, file:name, pass://vault/item/field or cred:scope/id",
		);
	return ref;
};

const view = (connection: Connection) => ({
	rid: connection.rid,
	name: connection.name,
	type: connection.type,
	config: connection.config,
	secretRef: connection.secretRef,
	datasets: datasetSources.filter((s) => s.connectionRid === connection.rid)
		.length,
});

const credentialRidOf = (ref: string | null | undefined) => {
	const match = ref?.match(/^cred:connection\/([A-Za-z0-9_-]+)$/);
	return match ? `ri.fossantir.main.credential.${match[1]}` : undefined;
};

const assertSecretUsable = async (ref: string | null | undefined) => {
	const rid = credentialRidOf(ref);
	if (rid) await assertAccess(rid, READ);
};

const find = (id: string) => {
	const connection = connections.find((c) => c.rid === decodeURIComponent(id));
	if (!connection) throw new Invalid("connection not found", 404);
	return connection;
};

const folderPath = (rid: string) => {
	const names: string[] = [];
	let current = resources.find((r) => r.rid === rid);
	while (current) {
		names.unshift(current.name);
		current = resources.find((r) => r.rid === current?.parent);
	}
	return `/${names.join("/")}`;
};

const folders = () =>
	resources
		.filter(
			(r) =>
				(r.type === "compass-folder" || r.type === "compass-project") &&
				r.parent !== null &&
				!trashedRids.has(r.rid),
		)
		.map((r) => ({ rid: r.rid, name: r.name, path: folderPath(r.rid) }))
		.sort((a, b) => a.path.localeCompare(b.path));

const slugOf = (name: string) =>
	name
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");

const register = async (
	connection: Connection,
	parent: string,
	requested: { table?: string; query?: string; name?: string }[],
) => {
	const folder = resources.find(
		(r) =>
			r.rid === parent &&
			(r.type === "compass-folder" || r.type === "compass-project"),
	);
	if (!folder || trashedRids.has(parent))
		throw new Invalid("pick a compass folder or project to register into", 404);
	if (!requested.length) throw new Invalid("pick at least one table");
	const planned = requested.map((item) => {
		const table = string(item.table);
		const query = string(item.query);
		if (table && query) throw new Invalid("pick table or query, not both");
		if (!table && !query) throw new Invalid("table or query is required");
		if (query && !/^\s*(select|with)\b/i.test(query))
			throw new Invalid("query datasets must use select or with");
		const inferred = table
			? table
					.split(/[./]/)
					.filter(Boolean)
					.pop()
					?.replace(/\.[A-Za-z0-9]+$/, "")
			: "query";
		const base = string(item.name) || inferred || table || query;
		return { table, query, name: base };
	});
	for (const { name } of planned)
		if (
			resources.some(
				(r) =>
					r.parent === parent && r.name === name && !trashedRids.has(r.rid),
			)
		)
			throw new Invalid(
				`${folder.name} already has a resource named ${name}`,
				409,
			);
	if (new Set(planned.map((p) => p.name)).size !== planned.length)
		throw new Invalid("two selected tables would get the same dataset name");
	const created = [];
	for (const { table, query, name } of planned) {
		const id = crypto.randomUUID();
		const datasetRid = `ri.foundry.main.dataset.${id}`;
		const fields = await registerVirtualDataset({
			connection,
			...(query ? { query } : { table }),
			datasetRid,
			name,
			parent,
			slug: id,
		});
		created.push({
			datasetRid,
			name,
			table: query ? null : table,
			query: query || null,
			fields: fields.length,
		});
	}
	await flush();
	return created;
};

const api: Service = {
	name: "fossantir-connections",
	prefix,
	handle: async ({ req, path, method, body, url }) => {
		if (!currentUser().isAdmin)
			return json({ error: "only admins can call this api" }, { status: 403 });
		const seg = path.slice(prefix.length).split("/").filter(Boolean);
		try {
			if (!seg.length && method === "GET") return json(connections.map(view));
			if (!seg.length && method === "POST") {
				const limited = checkRateLimit("pgWrite", req);
				if (limited) return limited;
				const reqBody = await body();
				const type = string(reqBody.type) as ConnectionType;
				if (!types.includes(type))
					throw new Invalid(`type must be one of ${types.join(", ")}`);
				const name = string(reqBody.name);
				const slug = slugOf(name);
				if (!slug) throw new Invalid("name is required");
				const rid = `ri.magritte..source.${slug}`;
				if (connections.some((c) => c.rid === rid || c.name === name))
					throw new Invalid(`a connection named ${name} already exists`, 409);
				const connection: Connection = {
					rid,
					name,
					type,
					config: cleanConfig(type, reqBody.config ?? {}),
					secretRef: cleanSecret(type, reqBody.secretRef),
				};
				await assertSecretUsable(connection.secretRef);
				connections.push(connection);
				claim(rid, "connection");
				await flush();
				return json(view(connection), { status: 201 });
			}
			if (seg[0] === "credentials" && method === "POST") {
				const limited = checkRateLimit("pgWrite", req);
				if (limited) return limited;
				const reqBody = await body();
				const secret = string(reqBody.secret ?? reqBody.value);
				if (!secret) throw new Invalid("secret is required");
				const id = slugOf(string(reqBody.id ?? reqBody.name)) || crypto.randomUUID();
				const credentialRid = credentialRidOf(`cred:connection/${id}`);
				if (credentialRid && claimOf(credentialRid)) await assertAccess(credentialRid, WRITE);
				await putCredential("connection", id, secret);
				if (credentialRid) claim(credentialRid, "credential");
				return json({ id, secretRef: `cred:connection/${id}` }, { status: 201 });
			}
			if (seg[0] === "folders" && method === "GET") return json(folders());
			if (!seg.length) return json({ error: "not found" }, { status: 404 });
			const connection = find(seg[0]);
			const checkConnectionAccess = () => {
				if (connection.type === "sqlite")
					enforceConnectionPathLimit(String(connection.config.path ?? ""));
				else if (connection.type === "duckdb" && connection.config.path)
					enforceConnectionPathLimit(String(connection.config.path));
				else if (connection.type === "files")
					enforceConnectionPathLimit(String(connection.config.root ?? ""));
			};
			if (seg.length === 1 && method === "GET") return json(view(connection));
			if (seg.length === 1 && method === "PUT") {
				const limited = checkRateLimit("pgWrite", req);
				if (limited) return limited;
				const reqBody = await body();
				connection.config = cleanConfig(
					connection.type,
					reqBody.config ?? connection.config,
				);
				if ("secretRef" in reqBody) {
					connection.secretRef = cleanSecret(
						connection.type,
						reqBody.secretRef,
					);
					await assertSecretUsable(connection.secretRef);
				}
				await closeConnection(connection.rid);
				await flush();
				return json(view(connection));
			}
			if (seg.length === 1 && method === "DELETE") {
				const limited = checkRateLimit("pgWrite", req);
				if (limited) return limited;
				const used = datasetSources.filter(
					(s) => s.connectionRid === connection.rid,
				).length;
				if (used)
					throw new Invalid(
						`${used} dataset${used === 1 ? "" : "s"} still read from this connection, move them to the trash first`,
						409,
					);
				connections.splice(connections.indexOf(connection), 1);
				await closeConnection(connection.rid);
				await flush();
				return json({ ok: true });
			}
			if (seg[1] === "test" && method === "POST") {
				const limited = checkRateLimit("external", req);
				if (limited) return limited;
				checkConnectionAccess();
				return json(await testConnection(connection));
			}
			if (seg[1] === "schemas" && method === "GET") {
				const limited = checkRateLimit("external", req);
				if (limited) return limited;
				checkConnectionAccess();
				return json(await listSchemas(connection));
			}
			if (seg[1] === "tables" && method === "GET") {
				const limited = checkRateLimit("external", req);
				if (limited) return limited;
				checkConnectionAccess();
				return json(
					await listTables(
						connection,
						url.searchParams.get("schema") ?? undefined,
					),
				);
			}
			if (seg[1] === "columns" && method === "GET") {
				const limited = checkRateLimit("external", req);
				if (limited) return limited;
				checkConnectionAccess();
				return json(
					await describeTable(connection, url.searchParams.get("table") ?? ""),
				);
			}
			if (seg[1] === "register" && method === "POST") {
				const limited = checkRateLimit("external", req);
				if (limited) return limited;
				checkConnectionAccess();
				const reqBody = await body();
				return json(
					await register(
						connection,
						string(reqBody.parent),
						Array.isArray(reqBody.tables) ? reqBody.tables : [],
					),
					{ status: 201 },
				);
			}
		} catch (e) {
			if (e instanceof AccessDeniedError) throw e;
			if (e instanceof Invalid)
				return json({ error: e.message }, { status: e.status });
			return json(
				{ error: (e as Error).message.slice(0, 500) },
				{ status: 502 },
			);
		}
		return json({ error: "not found" }, { status: 404 });
	},
};

export const connectionsPage: Service = {
	name: "fossantir-connections-page",
	prefix: "/fossantir/connections",
	handle: () => Response.redirect("/workspace/fossantir-connections", 302),
};

export default api;
