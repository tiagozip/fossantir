import { kvGet, kvSet, migrate, pg, transaction } from "../db";
import { actsForOrganization, createOrganization, listOrganizations, updateOrganization } from "../lib/access";
import { resolvePrincipal } from "../lib/authz";
import { currentUser } from "../lib/current-user";
import { org } from "../lib/store";
import { type Ctx, json, type Service } from "../router";

const prefix = "/multipass/api/organizations";
type Metadata = { displayName?: string; description?: string; disabled?: boolean; deleted?: boolean; deletionContextRid?: string; administrators?: Record<string, string[]>; crossOrganizationPermissions?: Record<string, unknown> };
const ns = "multipass-organization-management";
export const organizationManagementState = async (rid: string) => (await kvGet<Metadata>(ns, rid)) ?? {};
const get = organizationManagementState;
const save = (rid: string, value: Metadata) => kvSet(ns, rid, value);
export const administratorTypesOf = async (administrators: Metadata["administrators"], userId: string) => {
	const { disabled, groups } = await resolvePrincipal(userId);
	if (disabled) return [];
	return [userId, ...groups].flatMap((id) => administrators?.[id] ?? []);
};
export const isEditorType = (type: string) => type === "ADMIN" || type === "ADMINISTER";
export const mayEditOrganization = async (rid: string) => {
	const user = currentUser();
	if (user.isAdmin) return true;
	const { administrators, deleted, disabled } = await get(rid);
	return !deleted && !disabled && (await administratorTypesOf(administrators, user.id)).some(isEditorType);
};
export const mayViewAdministrators = async (rid: string, administrators: Metadata["administrators"]) => {
	const user = currentUser();
	return user.isAdmin || actsForOrganization(rid) || (await administratorTypesOf(administrators, user.id)).length > 0;
};
const lock = async (rids: string[]) => {
	for (const rid of [...new Set(rids)].sort()) await pg`select pg_advisory_xact_lock(hashtext(${`${ns}/${rid}`}))`;
};
export const grantOrganizationAdministrator = (rid: string, principalId: string) => transaction(async () => {
	await lock([rid]);
	const state = await get(rid);
	const types = new Set([...(state.administrators?.[principalId] ?? []), "ADMIN"]);
	await save(rid, { ...state, administrators: { ...state.administrators, [principalId]: [...types] } });
});
const fail = (status: number) => json({ errorCode: status === 404 ? "NOT_FOUND" : "PERMISSION_DENIED", errorName: status === 404 ? "Default:NotFound" : "Default:PermissionDenied", errorInstanceId: crypto.randomUUID(), parameters: {} }, { status });
const asIds = (value: unknown) => Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
const view = async (rid: string, name: string) => {
	const stored = await get(rid);
	const meta = (await mayViewAdministrators(rid, stored.administrators)) ? stored : { ...stored, administrators: {}, crossOrganizationPermissions: {}, deletionContextRid: undefined };
	return { rid, organizationRid: rid, displayName: meta.displayName ?? name, name: meta.displayName ?? name, description: meta.description ?? (await kvGet<string>("multipass-organizations", `description:${rid}`)) ?? "", markingId: rid.split(".").pop(), host: "localhost", administrators: meta.administrators ?? {}, disabled: meta.disabled ?? false, deleted: meta.deleted ?? false, deletionContextRid: meta.deletionContextRid ?? null, crossOrganizationPermissions: meta.crossOrganizationPermissions ?? {} };
};
const handle = async (ctx: Ctx) => {
	const { path, method, body } = ctx;
	const rest = path.slice(prefix.length);
	if (rest === "/all" && method === "GET") return json(await Promise.all(listOrganizations().map((o) => view(o.rid, o.name))));
	if ((rest === "/info" || rest === "/info/markingIds") && method === "POST") {
		const values = asIds(await body());
		const all = listOrganizations();
		return json((await Promise.all(values.flatMap((id) => {
			const found = all.find((o) => rest === "/info" ? o.rid === id : o.rid.split(".").pop() === id);
			return found ? [view(found.rid, found.name)] : [];
		}))).filter((item) => !item.deleted));
	}
	if (rest === "/permissions" && (method === "PUT" || method === "DELETE")) {
		const input = await body();
		const entries = Array.isArray(input) ? input : [input];
		const touched = entries.flatMap((entry) => method === "PUT" ? [entry?.organizationRid] : [entry?.organizationRid1, entry?.organizationRid2]).filter((rid): rid is string => typeof rid === "string");
		const mayEditAll = async () => (await Promise.all(touched.map(mayEditOrganization))).every(Boolean);
		if (!currentUser().isAdmin && (!touched.length || !(await mayEditAll()))) return fail(403);
		const organizations = new Set(listOrganizations().map((organization) => organization.rid));
		const target = (entry: { organizationRid?: string; organizationRid1?: string } | null) => method === "PUT" ? entry?.organizationRid : entry?.organizationRid1;
		if (entries.some((entry) => !organizations.has(target(entry) ?? ""))) return fail(404);
		await migrate();
		return transaction(async () => {
			await lock(touched);
			if (!(await mayEditAll())) return fail(403);
			for (const entry of entries) {
				const rid = method === "PUT" ? entry.organizationRid : entry.organizationRid1;
				const other = entry.organizationRid2;
				const state = await get(rid);
				const previous = state.crossOrganizationPermissions ?? {};
				if (method === "PUT") state.crossOrganizationPermissions = { ...previous, ...(entry?.additionalPermissions ?? {}) };
				else {
					delete previous[other];
					state.crossOrganizationPermissions = previous;
					if (listOrganizations().some((o) => o.rid === other)) {
						const reciprocal = await get(other);
						delete reciprocal.crossOrganizationPermissions?.[rid];
						await save(other, reciprocal);
					}
				}
				await save(rid, state);
			}
			return new Response(null, { status: 204 });
		});
	}
	if (rest === "" && method === "POST") {
		if (!currentUser().isAdmin) return fail(403);
		const input = await body();
		const name = typeof input?.displayName === "string" ? input.displayName.trim() : "";
		if (!name) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument", errorInstanceId: crypto.randomUUID(), parameters: {} }, { status: 400 });
		const created = createOrganization(name);
		await save(created.rid, { description: input.description ?? "", administrators: input.administrators ?? {}, crossOrganizationPermissions: {} });
		return json(await view(created.rid, created.name));
	}
	if (!rest.startsWith("/ri.")) return undefined;
	const match = rest.match(/^\/([^/]+)(?:\/(administrator-types-migration-complete|administrators|disable|register-for-deletion|undelete|unregister-for-deletion))?$/);
	if (!match) return undefined;
	const rid = decodeURIComponent(match[1]);
	const found = listOrganizations().find((o) => o.rid === rid);
	const suffix = match[2];
	if (!found) return suffix || method === "PUT" || method === "DELETE" ? fail(404) : undefined;
	if (suffix === "administrator-types-migration-complete" && method === "GET") {
		await migrate();
		const [row] = await pg`select to_regclass('user_organization_roles') is not null and to_regclass('group_organization_roles') is not null as complete`;
		return json(row.complete);
	}
	const edits = (!suffix && method === "PUT") || (suffix === "administrators" && method === "POST");
	const allowed = async () => edits ? mayEditOrganization(rid) : currentUser().isAdmin;
	if (!(await allowed())) return fail(403);
	const input = (method === "PUT" || method === "POST") ? await body() : {};
	await migrate();
	return transaction(async () => {
		await lock([rid]);
		if (!(await allowed())) return fail(403);
		const state = await get(rid);
		if (!suffix && method === "DELETE") {
			if (rid === org.rid) return fail(403);
			await save(rid, { ...state, deleted: true });
			return new Response(null, { status: 204 });
		}
		if (!suffix && method === "PUT") {
			if (typeof input?.displayName === "string" && input.displayName.trim()) {
				state.displayName = input.displayName.trim();
				updateOrganization(rid, state.displayName);
			}
			if (typeof input?.description === "string") state.description = input.description;
		} else if (suffix === "administrators" && method === "POST") {
			state.administrators = { ...state.administrators, ...Object.fromEntries(Object.entries(input?.principalIdMap ?? {}).map(([id, types]) => [id, asIds(types)])) };
		}
		else if (suffix === "disable" && method === "PUT") {
			if (rid === org.rid) return fail(403);
			state.disabled = true;
		}
		else if (suffix === "register-for-deletion" && method === "PUT") state.deletionContextRid = ctx.url.searchParams.get("deletionContextRid") ?? input?.deletionContextRid ?? "registered";
		else if (suffix === "unregister-for-deletion" && method === "PUT") state.deletionContextRid = undefined;
		else if (suffix === "undelete" && method === "POST") {
			state.deleted = false;
			state.disabled = false;
			state.deletionContextRid = undefined;
		}
		else return undefined;
		await save(rid, state);
		return !suffix || suffix === "administrators" ? json(await view(rid, listOrganizations().find((o) => o.rid === rid)?.name ?? found.name)) : new Response(null, { status: 204 });
	});
};
export default { name: "organization-management", prefix, handle } satisfies Service;
