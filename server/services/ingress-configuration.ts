import { kvGet, kvSet, pg, transaction } from "../db";
import { currentUser } from "../lib/current-user";
import { readEnrollments } from "../lib/enrollment-store";
import { ingressAllowlistOf, registeredSubdomains, subdomainRegistrationOf } from "./approvals";
import { json, type Service } from "../router";

type Patch = {
	rid: string;
	enrollmentRid: string;
	domain: string;
	status: "PENDING" | "APPLIED";
	proxied: boolean;
	configuration: Record<string, unknown>;
	createdBy: string;
	createdAt: string;
	appliedAt?: string;
};
type IngressState = {
	patches: Record<string, Patch>;
	migration: Record<string, "NOT_STARTED" | "IN_PROGRESS" | "COMPLETED" | "REVERTED">;
	palantirAccess: Record<string, boolean>;
	proxyProtocolMigrated: string[];
};

const prefix = "/control-panel/api/ingress";
const namespace = "ingress-configuration";
const key = "state";
const emptyState = (): IngressState => ({ patches: {}, migration: {}, palantirAccess: {}, proxyProtocolMigrated: [] });
const readState = async () => (await kvGet<IngressState>(namespace, key)) ?? emptyState();
const mutate = async <T>(fn: (state: IngressState) => T) => transaction(async () => {
	await pg`select pg_advisory_xact_lock(hashtext(${`${namespace}/${key}`}))`;
	const state = await readState();
	const result = fn(state);
	await kvSet(namespace, key, state);
	return result;
});
const invalid = () => json({ errorName: "Default:InvalidArgument", errorCode: "INVALID_ARGUMENT" }, 400);
const isConfiguration = (value: unknown): value is Record<string, unknown> =>
	value !== null && typeof value === "object" && !Array.isArray(value);
const appliedFor = (state: IngressState, enrollmentRid: string, domain: string) =>
	Object.values(state.patches)
		.filter((patch) => patch.enrollmentRid === enrollmentRid && patch.domain === domain && patch.status === "APPLIED")
		.sort((a, b) => (a.appliedAt ?? a.createdAt).localeCompare(b.appliedAt ?? b.createdAt) || a.rid.localeCompare(b.rid));
const patchRids = (body: unknown) => {
	if (Array.isArray(body)) return body.filter((value): value is string => typeof value === "string");
	if (body && typeof body === "object") {
		const value = (body as Record<string, unknown>).patchRids ?? (body as Record<string, unknown>).rids;
		if (Array.isArray(value)) return value.filter((rid): rid is string => typeof rid === "string");
	}
	return [];
};

export default {
	name: "ingress-configuration",
	prefix,
	async handle({ path, method, body, url }) {
		const relative = path.slice(prefix.length);
		const enrollments = await readEnrollments();
		if (method === "GET" && relative === "/migration-configuration") {
			const state = await readState();
			return json({ enabled: true, enrollmentStatuses: state.migration, proxyProtocolMigratedEnrollmentRids: state.proxyProtocolMigrated });
		}
		if (method === "GET" && relative === "/user-networking-info") {
			return json({ userId: currentUser().id, enrollmentRids: Object.keys(enrollments.enrollments), hosts: Object.values(enrollments.enrollments).flatMap((entry) => entry.hosts) });
		}
		if (method === "PUT" && relative === "/subdomains/by-rids") {
			const rids = patchRids(await body());
			return json(Object.fromEntries(rids.flatMap((rid) => {
				const name = rid.replace("ri.control-panel.main.subdomain.", "");
				const registration = subdomainRegistrationOf(name);
				if (!registration) return [];
				const allowed = ingressAllowlistOf(registration.enrollment ?? "");
				const groups = (ids: string[] = []) => ids.map((id) => ({ id, cidrs: allowed?.groups?.[id]?.cidrs ?? [], comment: allowed?.groups?.[id]?.comment ?? null }));
				return [[rid, { subdomainRid: rid, ingressConfiguration: { allowedCidrGroups: groups(allowed?.allowedCidrGroups), allowedProxyProtocolCidrGroups: groups(allowed?.allowedProxyProtocolCidrGroups), allowedCountries: [] } }]];
			})));
		}
		if (method === "PUT" && relative === "/patches") {
			const state = await readState();
			return json(patchRids(await body()).flatMap((rid) => state.patches[rid] ? [state.patches[rid]] : []));
		}
		if (method === "PUT" && relative === "/proxy-protocol/migrate") {
			const request = await body();
			const requested = Array.isArray(request?.enrollmentRids) ? request.enrollmentRids.filter((rid: unknown): rid is string => typeof rid === "string") : Object.keys(enrollments.enrollments);
			return json(await mutate((state) => {
				state.proxyProtocolMigrated = [...new Set([...state.proxyProtocolMigrated, ...requested])];
				return { migratedEnrollmentRids: requested };
			}));
		}
		const proxyMigration = relative.match(/^\/proxy-protocol\/migrate\/([^/]+)$/);
		if (method === "PUT" && proxyMigration) {
			const enrollmentRid = decodeURIComponent(proxyMigration[1]);
			if (!enrollments.enrollments[enrollmentRid]) return json({ errorName: "Default:NotFound" }, 404);
			return json(await mutate((state) => {
				state.proxyProtocolMigrated = [...new Set([...state.proxyProtocolMigrated, enrollmentRid])];
				return { enrollmentRid, migrated: true };
			}));
		}
		const updatePatch = relative.match(/^\/patch\/([^/]+)$/);
		if (method === "PUT" && updatePatch) {
			const patchRid = decodeURIComponent(updatePatch[1]);
			const request = await body();
			if (!isConfiguration(request)) return invalid();
			const { patch, status, ...fields } = request;
			if (patch !== undefined && !isConfiguration(patch)) return invalid();
			return mutate((state) => {
				const existing = state.patches[patchRid];
				if (!existing) return json({ errorName: "Default:NotFound" }, 404);
				existing.configuration = { ...existing.configuration, ...fields, ...patch };
				if (status === "APPLIED" && existing.status !== "APPLIED") {
					existing.status = "APPLIED";
					existing.appliedAt = new Date().toISOString();
				}
				return json(existing);
			});
		}
		const enrollmentRoute = relative.match(/^\/enrollment\/([^/]+)\/(.+)$/);
		if (!enrollmentRoute) return undefined;
		const enrollmentRid = decodeURIComponent(enrollmentRoute[1]);
		const action = enrollmentRoute[2];
		if (!enrollments.enrollments[enrollmentRid]) return json({ errorName: "Default:NotFound" }, 404);
		if (method === "GET" && action === "availability") {
			const state = await readState();
			return json(Boolean(enrollments.enrollments[enrollmentRid] && state.migration[enrollmentRid] !== "REVERTED"));
		}
		if (method === "GET" && action === "migration-status") return json({ enrollmentRid, status: (await readState()).migration[enrollmentRid] ?? "NOT_STARTED" });
		if (method === "GET" && action === "contributors-can-approve") return json({ enrollmentRid, contributorsCanApprove: enrollments.enrollments[enrollmentRid].organizations.length > 0 });
		if (method === "GET" && action === "pending-patch-rids") {
			const state = await readState();
			return json(Object.values(state.patches).filter((patch) => patch.enrollmentRid === enrollmentRid && patch.status === "PENDING").map((patch) => patch.rid));
		}
		const countries = action.match(/^domain\/([^/]+)\/allowable-countries$/);
		if (method === "GET" && countries) {
			const domain = decodeURIComponent(countries[1]);
			const state = await readState();
			const configured = appliedFor(state, enrollmentRid, domain).at(-1)?.configuration.allowedCountries;
			if (Array.isArray(configured) && configured.every((country) => typeof country === "string")) return json({ domain, countries: configured });
			const known = registeredSubdomains().some((entry) => entry.enrollment === enrollmentRid && entry.name === domain);
			return json({ domain, countries: known ? ["US", "CA", "GB"] : ["US"] });
		}
		const applied = action.match(/^applied-patches\/([^/]+)$/);
		if (method === "GET" && applied) {
			const domain = decodeURIComponent(applied[1]);
			const state = await readState();
			return json(appliedFor(state, enrollmentRid, domain));
		}
		if (method === "POST" && ["create-patch", "proxied-ingress/create-patch"].includes(action)) {
			const request = await body();
			if (!isConfiguration(request)) return invalid();
			const patch = await mutate((state) => {
				const rid = `ri.control-panel.main.ingress-patch.${crypto.randomUUID()}`;
				const created: Patch = { rid, enrollmentRid, domain: typeof request.domain === "string" ? request.domain : "default", status: "PENDING", proxied: action.startsWith("proxied"), configuration: request, createdBy: currentUser().id, createdAt: new Date().toISOString() };
				state.patches[rid] = created;
				return created;
			});
			return json(patch);
		}
		if (method === "PUT" && action === "palantir-access") {
			const request = await body();
			const query = url.searchParams.get("palantirAccessEnabled");
			const enabled = query === "true" || query === "false" ? query === "true" : typeof request === "boolean" ? request : request?.palantirAccessEnabled ?? request?.enabled;
			if (typeof enabled !== "boolean") return invalid();
			return json(await mutate((state) => ({ enrollmentRid, enabled: state.palantirAccess[enrollmentRid] = enabled })));
		}
		const transitions: Record<string, IngressState["migration"][string]> = { "start-migration": "IN_PROGRESS", "complete-migration": "COMPLETED", "revert-migration": "REVERTED" };
		if (method === "PUT" && transitions[action]) return json(await mutate((state) => ({ enrollmentRid, status: state.migration[enrollmentRid] = transitions[action] })));
		return undefined;
	},
} satisfies Service;
