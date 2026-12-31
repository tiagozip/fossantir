import { createHash, timingSafeEqual } from "node:crypto";
import { kvGet, pg, transaction } from "../db";
import { AccountError, addMember, createGroup, createUser, deleteGroup, getProvider, getUser, listGroups, removeMember, updateGroup, updateUser } from "../lib/accounts";
import { administration } from "../lib/authentication-providers";
import type { Service } from "../router";

const base = "/scim/v2";
const schemaUser = "urn:ietf:params:scim:schemas:core:2.0:User";
const schemaGroup = "urn:ietf:params:scim:schemas:core:2.0:Group";
const reply = (data: unknown, status = 200) => Response.json(data, { status, headers: { "cache-control": "no-store" } });
const fail = (status: number, detail: string) => reply({ schemas: ["urn:ietf:params:scim:api:messages:2.0:Error"], status: String(status), detail }, status);
const mapping = async (provider: string, kind: string, external: string) => {
	const [row] = await pg`select local_id from scim_mappings where provider_id = ${provider} and kind = ${kind} and external_id = ${external}`;
	return row?.local_id as string | undefined;
};
const userView = (user: Awaited<ReturnType<typeof getUser>>, externalId?: string) => user && ({ schemas: [schemaUser], id: user.id, externalId, userName: user.username, displayName: user.displayName, active: user.status === "active", emails: user.email ? [{ value: user.email, primary: true }] : [] });
const groupView = (group: Awaited<ReturnType<typeof listGroups>>[number], externalId?: string) => ({ schemas: [schemaGroup], id: group.id, externalId, displayName: group.name, members: group.members.map((id) => ({ value: id })) });
const find = async (provider: string, kind: string, id: string) => {
	const [row] = await pg`select external_id from scim_mappings where provider_id = ${provider} and kind = ${kind} and local_id = ${id}::uuid`;
	return row?.external_id as string | undefined;
};
const text = (value: unknown) => typeof value === "string" ? value.trim() : "";

const svc: Service = {
	name: "scim-v2",
	prefix: base,
	handle: async ({ req, method, path, body, url }) => {
		const match = path.match(/^\/scim\/v2\/([^/]+)\/(Users|Groups)(?:\/([^/]+))?$/);
		if (!match) return undefined;
		const [, providerId, kind, id] = match;
		const provider = await getProvider(providerId);
		if (!provider) return fail(401, "invalid provisioning provider");
		const [data, controlPanel] = await Promise.all([administration(provider), kvGet<{ enabled: boolean; enabledHosts: string[]; token?: string }>("scim", `provider:${providerId}`)]);
		const token = req.headers.get("authorization")?.match(/^Bearer (.+)$/i)?.[1];
		const hash = data.settings.scimTokenHash;
		const validHash = typeof hash === "string" && !!token && /^[0-9a-f]{64}$/.test(hash) && timingSafeEqual(Buffer.from(hash, "hex"), createHash("sha256").update(token).digest());
		const validToken = typeof controlPanel?.token === "string" && !!token && Buffer.byteLength(controlPanel.token) === Buffer.byteLength(token) && timingSafeEqual(Buffer.from(controlPanel.token), Buffer.from(token));
		if (!validHash && !validToken) return fail(401, "invalid provisioning token");
		if (!(controlPanel?.enabled ?? (data.settings.scimEnabled === true)) || (controlPanel?.enabledHosts.length && !controlPanel.enabledHosts.includes(url.hostname))) return fail(403, "provisioning is disabled");
		const type = kind === "Users" ? "user" : "group";
		try {
			return await transaction(async () => {
			if (method === "GET" && !id) {
				const rows = await pg`select external_id, local_id from scim_mappings where provider_id = ${providerId} and kind = ${type}`;
				const values = await Promise.all(rows.map(async (row) => type === "user" ? userView(await getUser(row.local_id), row.external_id) : (await listGroups()).filter((g) => g.id === row.local_id).map((g) => groupView(g, row.external_id))[0]));
				const filter = url.searchParams.get("filter")?.match(/^(userName|externalId|displayName) eq "([^"]+)"$/);
				if (url.searchParams.has("filter") && !filter) return fail(400, "unsupported filter");
				const filtered = values.filter((v) => v && (!filter || String((v as Record<string, unknown>)[filter[1]]) === filter[2]));
				const start = Math.max(1, Number(url.searchParams.get("startIndex")) || 1);
				const count = Math.max(0, Number(url.searchParams.get("count") ?? filtered.length));
				return reply({ schemas: ["urn:ietf:params:scim:api:messages:2.0:ListResponse"], totalResults: filtered.length, startIndex: start, itemsPerPage: filtered.slice(start - 1, start - 1 + count).length, Resources: filtered.slice(start - 1, start - 1 + count) });
			}
			if (method === "GET" && id) {
				const external = await find(providerId, type, id);
				if (!external) return fail(404, "resource not found");
				const result = type === "user" ? userView(await getUser(id), external) : (await listGroups()).filter((g) => g.id === id).map((g) => groupView(g, external))[0];
				return result ? reply(result) : fail(404, "resource not found");
			}
			if (method === "POST" && !id) {
				const input = await body();
				const external = text(input.externalId) || crypto.randomUUID();
				if (await mapping(providerId, type, external)) return fail(409, "externalId already exists");
				const value = type === "user" ? await createUser({ username: text(input.userName), displayName: text(input.displayName) || text(input.userName), email: text(input.emails?.[0]?.value) }) : await createGroup(text(input.displayName));
				await pg`insert into scim_mappings (provider_id, kind, external_id, local_id) values (${providerId}, ${type}, ${external}, ${value.id})`;
				if (type === "user" && input.active === false) await updateUser(value.id, { status: "disabled" });
				if (type === "group") for (const member of input.members ?? []) {
					if (!(await find(providerId, "user", member.value))) throw new AccountError("unknown member");
					await addMember(value.id, member.value);
				}
				const group = type === "group" ? (await listGroups()).find((g) => g.id === value.id) : undefined;
				return reply(group ? groupView(group, external) : userView(await getUser(value.id), external), 201);
			}
			const external = id ? await find(providerId, type, id) : undefined;
			if (!id || !external) return fail(404, "resource not found");
			if (method === "DELETE") {
				if (type === "user") {
					await updateUser(id, { status: "disabled" });
					const groups = await pg`select local_id from scim_mappings where provider_id = ${providerId} and kind = 'group'`;
					for (const group of groups) await removeMember(group.local_id, id);
				} else await deleteGroup(id);
				await pg`delete from scim_mappings where provider_id = ${providerId} and kind = ${type} and local_id = ${id}::uuid`;
				return new Response(null, { status: 204 });
			}
			if (method === "PUT" || method === "PATCH") {
				const input = await body();
				const changes = method === "PATCH" ? Object.create(null) : input;
				if (method === "PATCH") {
					if (!Array.isArray(input.Operations) || !input.Operations.length) return fail(400, "missing operations");
					for (const operation of input.Operations) {
						const op = text(operation.op).toLowerCase();
						if (!["replace", "add", "remove"].includes(op)) return fail(400, "unsupported operation");
						const path = text(operation.path);
						if (path === "members" && type === "group") {
							const group = (await listGroups()).find((g) => g.id === id);
							if (!group) return fail(404, "resource not found");
							const members = new Set<string>((changes.members ?? group.members.map((value) => ({ value }))).map((m: {value: string}) => m.value));
							if (op === "replace" || (op === "remove" && !operation.value)) members.clear();
							for (const m of operation.value ?? []) {
								if (op === "remove") members.delete(m.value); else members.add(m.value);
							}
							changes.members = [...members].map((value) => ({ value }));
						} else if (path && ["active", "displayName", "emails"].includes(path)) changes[path] = op === "remove" ? null : operation.value;
						else if (!path && op === "replace" && operation.value) Object.assign(changes, operation.value);
						else return fail(400, "unsupported attribute operation");
					}
				}
				if (type === "user") {
					const user = await getUser(id);
					if (!user) return fail(404, "resource not found");
					await updateUser(id, { displayName: text(changes.displayName) || user.displayName, email: Array.isArray(changes.emails) ? text(changes.emails[0]?.value) : user.email, status: changes.active === false ? "disabled" : changes.active === true ? "active" : user.status });
					return reply(userView(await getUser(id), external));
				}
				const group = (await listGroups()).find((g) => g.id === id);
				if (!group) return fail(404, "resource not found");
				if (changes.displayName) await updateGroup(id, { name: text(changes.displayName) });
				if (Array.isArray(changes.members)) {
					for (const member of group.members) await removeMember(id, member);
					for (const member of changes.members) {
						if (!(await find(providerId, "user", member.value))) throw new AccountError("unknown member");
						await addMember(id, member.value);
					}
				}
				const updated = (await listGroups()).find((g) => g.id === id);
				return updated ? reply(groupView(updated, external)) : fail(404, "resource not found");
			}
			return fail(405, "method not allowed");
			});
		} catch (error) {
			return error instanceof AccountError ? fail(error.status, error.message) : fail(400, error instanceof Error ? error.message : "invalid input");
		}
	},
};
export default svc;
