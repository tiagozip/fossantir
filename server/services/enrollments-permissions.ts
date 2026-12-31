import { kvGet } from "../db";
import { listUsers } from "../lib/accounts";
import { permissionDenied } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";
import { enrollmentAccessForUsers } from "./enrollment-permissions";

const defaultResourceRid = "ri.resource-policy-manager..resource-management-enrollment.fossantir";
const defaultControlPanelRid = "ri.control-panel.main.enrollment.fossantir";

const prefix = "/resource-policy-manager/api/enrollment-permissions";

const values = (input: unknown): unknown[] => {
	if (Array.isArray(input)) return input;
	if (!input || typeof input !== "object") return [];
	const record = input as Record<string, unknown>;
	for (const value of [record.userIds, record.users, record.enrollmentRids, record.rids]) {
		if (Array.isArray(value)) return value;
	}
	return [];
};

const ids = (input: unknown) => values(input).flatMap((value) => {
	if (typeof value === "string") return [value];
	if (!value || typeof value !== "object") return [];
	const record = value as Record<string, unknown>;
	const id = record.userId ?? record.id ?? record.enrollmentRid ?? record.rid;
	return typeof id === "string" ? [id] : [];
});

const controlPanelRid = async (rid: string) => {
	const enrollments = await kvGet<Array<{ rid: string; controlPanelEnrollmentRid?: string }>>("resource-policy-manager", "enrollments");
	return enrollments?.find((enrollment) => enrollment.rid === rid)?.controlPanelEnrollmentRid ?? (rid === defaultResourceRid ? defaultControlPanelRid : rid);
};

const activeUsers = async () => (await listUsers()).filter((user) => user.status === "active");
const accessForCurrentUser = async (rid: string) => {
	const caller = currentUser();
	const stored = (await activeUsers()).find((user) => user.id === caller.id);
	return enrollmentAccessForUsers(await controlPanelRid(rid), [{ ...caller, groups: stored?.groups }]);
};

export default {
	name: "enrollments-permissions",
	prefix,
	async handle({ path, method, body }) {
		const rest = path.slice(prefix.length);
		if (method === "PUT" && rest === "/view-usage/bulk") {
			const requested = ids(await body());
			const access = await Promise.all(requested.map(async (rid) => [rid, (await accessForCurrentUser(rid))[currentUser().id].canView] as const));
			return json(Object.fromEntries(access));
		}
		const match = rest.match(/^\/(edit-billing-metadata|edit-budgets|edit-metric-widgets|enrollmentViewers|view-billing-metadata|view-budgets|view-currency|view-metric-widgets|view-usage)\/([^/]+)$/);
		if (!match) return undefined;
		const [, operation, encodedRid] = match;
		const rid = decodeURIComponent(encodedRid);
		const enumeratesUsers = method === "POST" && (operation === "enrollmentViewers" || operation === "view-budgets");
		if (enumeratesUsers && !currentUser().isAdmin && !(await accessForCurrentUser(rid))[currentUser().id].canEdit) return permissionDenied();
		if (method === "POST" && operation === "enrollmentViewers") {
			const users = await activeUsers();
			const access = await enrollmentAccessForUsers(await controlPanelRid(rid), users);
			return json(users.filter((user) => access[user.id].canView).map((user) => user.id));
		}
		if (method === "POST" && operation === "view-budgets") {
			const users = await activeUsers();
			const requested = new Set(ids(await body()));
			const selected = users.filter((user) => requested.has(user.id));
			const access = await enrollmentAccessForUsers(await controlPanelRid(rid), selected);
			return json(Object.fromEntries(selected.map((user) => [user.id, access[user.id].canView])));
		}
		if (method !== "GET") return undefined;
		const access = (await accessForCurrentUser(rid))[currentUser().id];
		return json(operation.startsWith("edit-") ? access.canEdit : access.canView);
	},
} satisfies Service;
