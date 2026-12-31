import { kvGet, kvSet, migrate, pg, transaction } from "../db";
import { isAdminCaller } from "../lib/access";
import { conjureErrorResponse, permissionDenied } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";

type Json = Record<string, any>;
type Limits = { projectLimit?: Json; userGroupOverrides: Json[] };
const prefix = "/language-model-service/api/project-limits/enrollment";
const namespace = "project-limits";

const read = async (enrollmentRid: string): Promise<Limits> =>
	(await kvGet<Limits>(namespace, enrollmentRid)) ?? { userGroupOverrides: [] };

const svc: Service = {
	name: "project-limits",
	prefix,
	handle: async ({ path, method, body }) => {
		const match = path
			.slice(prefix.length)
			.match(
				/^\/([^/]+)\/(project-limit|user-group-override)(?:\/([^/]+))?(?:\/(v2))?$/,
			);
		if (!match) return undefined;
		const enrollmentRid = decodeURIComponent(match[1]);
		const resource = match[2];
		const segment = match[3];
		const version = match[4] ?? (segment === "v2" ? "v2" : undefined);
		if (resource === "project-limit" && segment) return undefined;
		if (method !== "GET") {
			if (!currentUser().isAdmin) return permissionDenied();
			if (!isAdminCaller()) return conjureErrorResponse("PERMISSION_DENIED");
		}
		await migrate();
		return transaction(async () => {
			if (method !== "GET")
				await pg`select pg_advisory_xact_lock(hashtext(${namespace}), hashtext(${enrollmentRid}))`;
			const state = await read(enrollmentRid);
			if (resource === "project-limit") {
				if (method === "GET")
					return json({
						projectLimit: state.projectLimit ?? null,
						userGroupOverrides: state.userGroupOverrides,
					});
				if (method === "POST" || method === "PUT") {
					const value = await body();
					state.projectLimit = {
						...value,
						enrollmentRid,
						updatedAt: new Date().toISOString(),
					};
					await kvSet(namespace, enrollmentRid, state);
					return json(state.projectLimit, method === "POST" ? 201 : 200);
				}
				if (method === "DELETE") {
					const deleted = state.projectLimit ?? null;
					delete state.projectLimit;
					await kvSet(namespace, enrollmentRid, state);
					return json({ deleted });
				}
			}
			if (resource === "user-group-override") {
				if (method === "POST" && (!segment || segment === "v2")) {
					const value = await body();
					const created = {
						...value,
						id: value.id ?? crypto.randomUUID(),
						enrollmentRid,
						version: version ?? "v1",
					};
					if (state.userGroupOverrides.some((entry) => entry.id === created.id))
						return json(
							{ errorName: "LanguageModelService:UserGroupOverrideAlreadyExists", parameters: { enrollmentRid, userGroupOverrideId: created.id } },
							409,
						);
					state.userGroupOverrides.push(created);
					await kvSet(namespace, enrollmentRid, state);
					return json(created, 201);
				}
				if (method === "PUT" && segment && segment !== "v2") {
					const value = await body();
					const index = state.userGroupOverrides.findIndex(
						(entry) => entry.id === decodeURIComponent(segment),
					);
					if (index < 0)
						return json(
							{ errorName: "LanguageModelService:UserGroupOverrideNotFound", parameters: { enrollmentRid, userGroupOverrideId: decodeURIComponent(segment) } },
							404,
						);
					state.userGroupOverrides[index] = {
						...state.userGroupOverrides[index],
						...value,
						id: decodeURIComponent(segment),
						version: version ?? "v1",
					};
					await kvSet(namespace, enrollmentRid, state);
					return json(state.userGroupOverrides[index]);
				}
				if (method === "DELETE" && !segment) {
					const value = await body();
					const id = value.userGroupOverrideId ?? value.id;
					const removed = state.userGroupOverrides.find(
						(entry) => entry.id === id,
					);
					state.userGroupOverrides = state.userGroupOverrides.filter(
						(entry) => entry.id !== id,
					);
					await kvSet(namespace, enrollmentRid, state);
					return json({ deleted: removed ?? null });
				}
			}
			return undefined;
		});
	},
};
export const controlPanelAlias: Service = {
	name: "project-limits-control-panel-alias",
	prefix: "/control-panel/api/project-limits/enrollment",
	handle: (ctx) =>
		svc.handle({
			...ctx,
			path: prefix + ctx.path.slice(controlPanelAlias.prefix.length),
		}),
};
export default svc;
