import {
	createUser,
	deleteUser,
	deleteUserSessions,
	getProvider,
	listProviders,
	listGroups,
	listUsers,
	updateUser,
	userSnapshot,
} from "../lib/accounts";
import { kvGet, kvSet, migrate, pg, transaction } from "../db";
import { actsForOrganization, administersOrganization, isAdminCaller, listOrganizations, organizationsOf } from "../lib/access";
import { invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { currentUser, hasCurrentOrganizationRole } from "../lib/current-user";
import { editEnrollments, type Enrollment, readEnrollments } from "../lib/enrollment-store";
import { persistentMap } from "../lib/persistent-state";
import { me, org, principals } from "../lib/store";
import { enrollmentRid } from "../lib/workspace-settings-store";
import { mayEditOrganization, mayViewAdministrators, organizationManagementState } from "./organization-management";
import { type Ctx, json, type Service } from "../router";
import { handleFilesystems } from "./_control-panel-filesystems";
import { emailAvailability, handleUserDirectory } from "./_control-panel-user-directory";
import {
	adminRoleIds,
	adminRoleMembers,
	adminRoles,
	setAdminRoleMembers,
} from "./_org-roles";
import {
	type CidrGroup,
	createTask,
	ingressAllowlistOf,
	registeredSubdomains,
	subdomainRegistrationOf,
	subdomainRegistrationTasks,
	unregisterSubdomain,
	visible,
} from "./approvals";
import { edgeSettings } from "./edge-control-panel";
import { productTraits } from "../lib/product-flavor";
import enrollmentManagement from "./enrollment-management";
import { controlPanelAuthenticationProvider } from "./authentication-provider";

const prefix = "/control-panel/api";
const fileSystemRid = "ri.compass.main.filesystem.fossantir";
const t0 = "2026-11-01T09:00:00.000Z";

const enrollmentNameKey = ["control-panel", `name:${enrollmentRid}`] as const;

const orgSettings: Record<string, unknown> = {
	allowUserFeedback: true,
	allowMarkingRequests: true,
	allowExternalSharing: false,
	defaultFileSystem: fileSystemRid,
	sessionTimeoutMinutes: 480,
	passwordPolicy: { minLength: 12, requireMixedCase: true, requireDigit: true },
	branding: { displayName: org.name, logoUrl: null },
};

const orgView = async () => ({
	rid: org.rid,
	name: org.name,
	displayName: org.name,
	enrollmentRid,
	markings: [],
	hosts: (await readEnrollments()).enrollments[enrollmentRid].hosts,
	createdAt: t0,
});

const legacyEnrollment = await kvGet<Partial<Enrollment>>("control-panel", "enrollment");
const savedEnrollmentName = await kvGet<{ name: string }>(...enrollmentNameKey);
if (savedEnrollmentName?.name || legacyEnrollment?.name || legacyEnrollment?.hosts?.length) {
	await editEnrollments(async ({ enrollments }) => {
		if (await kvGet("control-panel", "enrollment-management")) return;
		const current = enrollments[enrollmentRid];
		current.name = savedEnrollmentName?.name ?? legacyEnrollment?.name ?? org.name;
		if (legacyEnrollment?.hosts?.length) replaceEnrollmentHosts(current, legacyEnrollment.hosts);
		return current;
	});
}

let defaultEnrollmentName = (await readEnrollments()).enrollments[enrollmentRid].name;

function replaceEnrollmentHosts(current: Enrollment, hosts: string[]) {
	current.hosts = [...new Set(hosts)];
	current.defaultHost = current.hosts[0];
	for (const orgHosts of Object.values(current.organizationHosts)) {
		if (!current.hosts.includes(orgHosts.primaryHost)) orgHosts.primaryHost = current.defaultHost;
		orgHosts.additionalHosts = orgHosts.additionalHosts.filter((host) => current.hosts.includes(host) && host !== orgHosts.primaryHost);
	}
}

const { map: triageRules, save: saveTriageRules } = await persistentMap<
	string,
	unknown
>("control-panel", "triage-rules");

const toUser = (p: (typeof principals)[number]) => ({
	id: p.id,
	username: p.username,
	displayName: p.displayName,
	email: p.email,
	organization: org.rid,
	realm: "fossantir",
	enabled: true,
	attributes: {},
	type: p.type,
});

const toGroup = (p: (typeof principals)[number]) => ({
	id: p.id,
	name: p.displayName,
	displayName: p.displayName,
	organizations: [org.rid],
	realm: "fossantir",
	memberCount:
		p.username === "everyone"
			? principals.filter((x) => x.type === "user").length
			: 0,
	attributes: {},
});

const asList = (v: unknown): string[] =>
	Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];

type SubdomainPrincipal = { principalId: string; principalType: string };

const subdomainRidPrefix = "ri.control-panel.main.subdomain.";

const subdomainView = (key: string) => {
	const name = key.startsWith(subdomainRidPrefix)
		? key.slice(subdomainRidPrefix.length)
		: key;
	const registration = subdomainRegistrationOf(name);
	if (!registration) return undefined;
	return {
		rid: `${subdomainRidPrefix}${name}`,
		name,
		enrollmentRid: registration.enrollment ?? enrollmentRid,
		creationTime: registration.creationTime,
		requestedBy: registration.requestedBy,
		approvalTaskRid: registration.taskRid,
	};
};

const MAX_CIDRS_PER_DOMAIN = 500;

const ingressConfigurationOf = (enrollment: string) => {
	const stored = ingressAllowlistOf(enrollment);
	const groups = (ids: string[] = []) =>
		ids.map((id) => ({
			id,
			cidrs: stored?.groups?.[id]?.cidrs ?? [],
			comment: stored?.groups?.[id]?.comment ?? null,
		}));
	return {
		allowedCidrGroups: groups(stored?.allowedCidrGroups),
		allowedProxyProtocolCidrGroups: groups(stored?.allowedProxyProtocolCidrGroups),
		allowedCountries: [],
	};
};

const replaceHosts = async (rid: string, raw: unknown[]) => {
	if (!isAdminCaller()) return permissionDenied();
	const hosts = asList(raw);
	return editEnrollments(async ({ enrollments }) => {
		const current = Object.hasOwn(enrollments, rid) ? enrollments[rid] : undefined;
		if (!current) return resourceNotFound("Default:NotFound");
		if (Object.values(enrollments).some((e) => e !== current && e.hosts.some((host) => hosts.includes(host))))
			return invalidArgument("Default:InvalidArgument", { message: "host already belongs to another enrollment" });
		if (hosts.length) replaceEnrollmentHosts(current, hosts);
		return json(current.hosts);
	});
};

export const enrollmentAdminCompatibility: Service = {
	name: "control-panel-enrollment-admin-compatibility",
	prefix: `${enrollmentManagement.prefix}/enrollment`,
	handle: async (ctx) => {
		if (ctx.method !== "PUT") return;
		const match = ctx.path.match(/^\/control-panel\/api\/admin\/enrollment\/([^/]+)(\/hosts)?$/);
		if (!match) return;
		const rid = decodeURIComponent(match[1]);
		if (match[2]) {
			const raw = await ctx.body();
			if (Array.isArray(raw)) return replaceHosts(rid, raw);
		} else if (rid === enrollmentRid) {
			const result = await transaction(async () => {
				const renamed = await enrollmentManagement.handle(ctx);
				if (renamed?.ok) {
					const { enrollments } = await readEnrollments();
					await kvSet(...enrollmentNameKey, { name: enrollments[enrollmentRid].name });
				}
				return renamed;
			});
			if (result?.ok) defaultEnrollmentName = (await readEnrollments()).enrollments[enrollmentRid].name;
			return result;
		}
	},
};

const filesystemPrefix = `${prefix}/filesystems`;
const legacyFilesystemRids = new Set([fileSystemRid, "ri.compass.main.filesystem.system"]);
const filesystemActions = new Set([
	"add-organization",
	"cancel-deletion",
	"mark-as-default",
	"mark-as-non-default",
	"reset",
]);

const svc: Service = {
	name: "control-panel",
	prefix,
	handle: async (ctx: Ctx) => {
		const { path, method, body, url, req } = ctx;
		if (path === filesystemPrefix || path.startsWith(`${filesystemPrefix}/`)) {
			if (method === "GET" && path === `${filesystemPrefix}/default/on-behalf-of`)
				return handleFilesystems({ ...ctx, path: `${filesystemPrefix}/default` });
			const [rid, action] = path.slice(filesystemPrefix.length + 1).split("/");
			if (
				action &&
				legacyFilesystemRids.has(decodeURIComponent(rid)) &&
				!filesystemActions.has(decodeURIComponent(action))
			)
				return json(null);
			return handleFilesystems(ctx);
		}
		if (method === "GET" && path === `${prefix}/user-settings`)
			return json({ favorites: (await kvGet<string[]>("control-panel-favorites", currentUser().id)) ?? [] });
		const favorite = path.match(/^\/control-panel\/api\/user-settings\/(add|remove)-favorite\/([^/]+)$/);
		if (method === "PUT" && favorite) {
			const key = currentUser().id;
			const favorites = new Set((await kvGet<string[]>("control-panel-favorites", key)) ?? []);
			const id = decodeURIComponent(favorite[2]);
			if (favorite[1] === "add") favorites.add(id);
			else favorites.delete(id);
			await kvSet("control-panel-favorites", key, [...favorites]);
			return json(null);
		}

		const ingressMatch = path.match(
			/^\/control-panel\/api\/ingress\/enrollment\/([^/]+)$/,
		);
		if (method === "GET" && ingressMatch)
			return json({
				rid: ingressMatch[1],
				domains: registeredSubdomains()
					.filter((s) => s.enrollment === ingressMatch[1])
					.map((s) => s.name),
				maxCidrsPerDomain: MAX_CIDRS_PER_DOMAIN,
				palantirAccessEnabled: true,
				ingressConfiguration: ingressConfigurationOf(ingressMatch[1]),
			});

		const subdomainIngress = path.match(
			/^\/control-panel\/api\/ingress\/subdomain\/([^/]+)$/,
		);
		if (method === "GET" && subdomainIngress) {
			const found = subdomainView(decodeURIComponent(subdomainIngress[1]));
			if (!found) return json(null, { status: 404 });
			return json({
				subdomainRid: found.rid,
				ingressConfiguration: ingressConfigurationOf(found.enrollmentRid),
			});
		}
		if (method === "PUT" && path === `${prefix}/ingress/subdomains/by-rids`)
			return json(
				Object.fromEntries(
					asList(await body()).flatMap((rid) => {
						const found = subdomainView(rid);
						return found
							? [[rid, { subdomainRid: rid, ingressConfiguration: ingressConfigurationOf(found.enrollmentRid) }]]
							: [];
					}),
				),
			);

		const pending = () => subdomainRegistrationTasks().filter((task) => ["PENDING_APPROVAL", "DRAFT"].includes(task.status));
		const taskEnrollment = (task: ReturnType<typeof pending>[number]) => {
			const req = task.request as Record<string, unknown>;
			return req?.enrollmentRid ?? req?.enrollment;
		};
		if (method === "POST" && ["/subdomain/request-subdomain-registration", "/subdomain/request-subdomain-registration-on-behalf-of"].includes(path.slice(prefix.length))) {
			const request = await body();
			const name = request?.subdomain ?? request?.name;
			const enrollment = request?.enrollmentRid ?? request?.enrollment;
			if (typeof name !== "string" || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(name) || typeof enrollment !== "string") return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
			if (subdomainRegistrationOf(name) || pending().some((t) => (t.request as { subdomain?: string })?.subdomain === name)) return json({ errorCode: "CONFLICT", errorName: "Default:Conflict" }, 409);
			const onBehalfOf = path.endsWith("-on-behalf-of");
			const delegate = onBehalfOf ? req.headers.get("On-Behalf-Of") : undefined;
			if (onBehalfOf && (!delegate || !currentUser().isAdmin)) return json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" }, 403);
			const reviewers = (await listUsers()).filter((user) => user.isAdmin).map((user) => user.id);
			const task = createTask({ taskType: "control-panel:register-subdomain", title: `Register ${name}`, reviewers, request: { ...request, subdomain: name, enrollmentRid: enrollment, enrollment }, subtasks: [{ subdomain: name, enrollment }] }, delegate ?? currentUser().id);
			return json(task);
		}
		if (method === "PUT" && path === `${prefix}/subdomain/can-reserve-subdomain`) {
			const request = await body();
			const name = typeof request === "string" ? request : request?.subdomain ?? request?.name;
			return json(typeof name === "string" && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(name) && !subdomainRegistrationOf(name) && !pending().some((t) => (t.request as { subdomain?: string })?.subdomain === name));
		}
		if (method === "PUT" && path === `${prefix}/subdomain/subdomain-registration-requests/sites-service-migration`) {
			if (!currentUser().isAdmin) return json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" }, 403);
			const request = await body();
			const rid = typeof request?.subdomainRid === "string" ? request.subdomainRid : request?.rid;
			const found = typeof rid === "string" ? subdomainView(rid) : undefined;
			if (!found) return json(null, 404);
			await kvSet("control-panel:subdomain", `${found.rid}:sites-service-migration`, request);
			return json({ subdomainRid: found.rid, sitesServiceMigration: request });
		}
		if (method === "PUT" && path === `${prefix}/subdomain/subdomain-registration-requests`) {
			const raw = await body();
			const ids = asList(Array.isArray(raw) ? raw : raw?.rids ?? raw?.taskRids);
			return json(Object.fromEntries(subdomainRegistrationTasks().filter((task) => ids.includes(task.taskRid) && visible(task)).map((task) => [task.taskRid, task])));
		}
		const searchSubdomains = path.match(/^\/control-panel\/api\/subdomain\/enrollments\/([^/]+)\/search$/);
		if (method === "PUT" && searchSubdomains) {
			const request = await body();
			const query = typeof request?.query === "string" ? request.query.toLowerCase() : "";
			return json(registeredSubdomains().filter((s) => s.enrollment === decodeURIComponent(searchSubdomains[1]) && s.name.toLowerCase().includes(query)).map((s) => subdomainView(s.name)));
		}
		if (method === "PUT" && path === `${prefix}/subdomain/enrollments/search-by-enrollments`) {
			const request = await body();
			const ids = asList(Array.isArray(request) ? request : request?.enrollmentRids);
			return json(Object.fromEntries(ids.map((id) => [id, registeredSubdomains().filter((s) => s.enrollment === id).map((s) => subdomainView(s.name))])));
		}
		const registrationInfo = path.match(/^\/control-panel\/api\/subdomain\/enrollments\/([^/]+)\/subdomain-registration-info$/);
		if (method === "GET" && registrationInfo) {
			const id = decodeURIComponent(registrationInfo[1]);
			return json({ frontDoorDomains: [{ domain: "localhost", subdomainsCapability: { type: "supported", supported: { managedByControlPanel: true } } }], environmentDomainsForListeners: [], registeredSubdomains: registeredSubdomains().filter((s) => s.enrollment === id).map((s) => subdomainView(s.name)), pendingRegistration: pending().filter((t) => visible(t) && taskEnrollment(t) === id) });
		}
		const domainSetting = path.match(/^\/control-panel\/api\/subdomain\/([^/]+)\/(policy|default-realm)$/);
		if (domainSetting) {
			const found = subdomainView(decodeURIComponent(domainSetting[1]));
			if (!found) return json(null, 404);
			const key = `${found.rid}:${domainSetting[2]}`;
			if (method === "PUT") {
				if (!currentUser().isAdmin) return json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" }, 403);
				const request = await body();
				if (!request?.roleGrantChanges) {
					await kvSet("control-panel:subdomain", key, request);
					return new Response(null, { status: 204 });
				}
				const { roleGrantChanges, ...input } = request;
				const stored = await kvGet<{ roleGrants?: Record<string, SubdomainPrincipal[]> }>("control-panel:subdomain", key);
				const roleGrants = { ...stored?.roleGrants };
				const same = (a: SubdomainPrincipal) => (b: SubdomainPrincipal) => a.principalId === b.principalId && a.principalType === b.principalType;
				for (const [roleId, change] of Object.entries(roleGrantChanges as Record<string, { principalsToAdd?: SubdomainPrincipal[]; principalsToRemove?: SubdomainPrincipal[] }>)) {
					const kept = (roleGrants[roleId] ?? []).filter((held) => !change.principalsToRemove?.some(same(held)));
					roleGrants[roleId] = [...kept, ...(change.principalsToAdd ?? []).filter((added) => !kept.some(same(added)))];
				}
				await kvSet("control-panel:subdomain", key, { ...stored, ...input, roleGrants });
				return new Response(null, { status: 204 });
			}
			if (method === "GET" && domainSetting[2] === "policy") return json((await kvGet("control-panel:subdomain", key)) ?? {});
		}
		const enrollmentSubdomains = path.match(
			/^\/control-panel\/api\/subdomain\/enrollments\/([^/]+)(\/top-level)?$/,
		);
		if (method === "GET" && enrollmentSubdomains)
			return json(
				registeredSubdomains()
					.filter((s) => s.enrollment === enrollmentSubdomains[1])
					.map((s) => subdomainView(s.name)),
			);
		if (
			method === "GET" &&
			/^\/control-panel\/api\/subdomain\/enrollments\/[^/]+(\/top-level)?\/pending-registration$/.test(path)
		)
			return json(pending().filter((task) => visible(task) && taskEnrollment(task) === decodeURIComponent(path.split("/")[5])));
		if (method === "PUT" && path === `${prefix}/subdomain/by-rids`)
			return json(
				Object.fromEntries(
					asList(await body()).flatMap((rid) => {
						const found = subdomainView(rid);
						return found ? [[rid, found]] : [];
					}),
				),
			);
		const oneSubdomain = path.match(/^\/control-panel\/api\/subdomain\/([^/]+)$/);
		if (oneSubdomain && method === "DELETE") {
			if (!currentUser().isAdmin) return json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" }, 403);
			const found = subdomainView(decodeURIComponent(oneSubdomain[1]));
			if (!found || !(await unregisterSubdomain(found.name))) return json(null, 404);
			await pg`delete from kv where namespace = 'control-panel:subdomain' and starts_with(key, ${`${found.rid}:`})`;
			return new Response(null, { status: 204 });
		}
		if (method === "GET" && oneSubdomain) {
			const found = subdomainView(decodeURIComponent(oneSubdomain[1]));
			return found ? json({ ...found, defaultRealm: await kvGet("control-panel:subdomain", `${found.rid}:default-realm`), sitesServiceMigration: await kvGet("control-panel:subdomain", `${found.rid}:sites-service-migration`) }) : json(null, { status: 404 });
		}

		const ingressAvail = path.match(
			/^\/control-panel\/api\/ingress\/enrollment\/([^/]+)\/availability$/,
		);
		if (method === "GET" && ingressAvail) return json(true);

		const cmdAvail = path.match(
			/^\/control-panel\/api\/customer-managed-domains\/([^/]+)\/availability-status$/,
		);
		if (method === "GET" && cmdAvail) return json({ available: false });

		const corsAvail = path.match(
			/^\/control-panel\/api\/cors\/enrollment\/([^/]+)\/is-available$/,
		);
		if (method === "GET" && corsAvail) return json(false);

		if (path.startsWith(`${prefix}/user-directory`)) {
			const result = await handleUserDirectory(path.slice(prefix.length), method, body);
			if (result) return result;
		}
		const rest = path.slice(prefix.length);
		const roleList = rest === "/org-admin/admin-role" && method === "GET";
		const bulkMembers = rest === "/org-admin/admin-role/members" && method === "PUT";
		const memberRole = rest.match(/^\/org-admin\/admin-role\/([^/]+)\/members-v2$/)?.[1];
		if (roleList || bulkMembers || (memberRole && (method === "GET" || method === "PUT"))) {
			if (memberRole && !adminRoleIds.includes(memberRole))
				return invalidArgument("Default:InvalidArgument", { adminRoleId: memberRole });
			if (memberRole && method === "PUT" && !currentUser().isAdmin)
				return permissionDenied();
			const raw = method === "PUT" ? await body() : undefined;
			const orgRid = raw?.orgRid ?? url.searchParams.get("orgRid") ?? org.rid;
			if (!listOrganizations().some((organization) => organization.rid === orgRid))
				return invalidArgument("Default:InvalidArgument", { orgRid });
			if (!actsForOrganization(orgRid)) return permissionDenied();
			if (roleList)
				return json({
					adminRoles: await Promise.all(adminRoles.map(async (role) => ({
						...role,
						memberCount: (await adminRoleMembers(role.adminRoleId, orgRid)).length,
					}))),
				});
			if (bulkMembers) {
				const wanted = asList(raw?.adminRoleIds).filter((id): id is string => typeof id === "string" && adminRoleIds.includes(id));
				return json({
					principalsByAdminRoleId: Object.fromEntries(
						await Promise.all(wanted.map(async (id) => [id, await adminRoleMembers(id, orgRid)] as const)),
					),
				});
			}
			if (!memberRole) return undefined;
			if (method === "GET") return json(await adminRoleMembers(memberRole, orgRid));
			if (!Array.isArray(raw?.adminMembers) || !raw.adminMembers.every((principal: Record<string, unknown> | null) => {
				const type = principal?.type;
				if (type !== "userId" && type !== "group" && type !== "everyone" && type !== "username") return false;
				const value = principal?.[type];
				if (type === "username") return Boolean(value);
				if (!value || typeof value !== "object") return false;
				if (type === "everyone") return "organizationRid" in value && value.organizationRid === orgRid;
				return "id" in value && typeof value.id === "string" && value.id.length > 0;
			})) return invalidArgument("Default:InvalidArgument");
			await setAdminRoleMembers(memberRole, raw.adminMembers, orgRid);
			return new Response(null, { status: 204 });
		}
		const seg = rest.split("/").filter(Boolean);

		if (seg[0] === "environment" && method === "GET") {
			const current = (await readEnrollments()).enrollments[enrollmentRid];
			if (seg[1] === "available-platforms") {
				const bootstrap = current?.creationSettings.platformBootstrap as Record<string, unknown> | undefined;
				const bootstrapped = Object.keys(bootstrap ?? {}).map((name) => name.toUpperCase());
				return json({ platforms: [...new Set([...bootstrapped, ...productTraits().platforms])] });
			}
			if (seg[1] === "applied-apollo-labels") return json({ labels: current?.creationSettings.apolloLabels ?? {} });
			if (seg[1] === "is-itar") return json({ isItar: current?.restrictions.isItar === true });
		}

		if (seg[0] === "enrollments") {
			const { enrollments } = await readEnrollments();
			const organizations = new Map(listOrganizations().map((o) => [o.rid, o]));
			const assigned = new Set(Object.values(enrollments).flatMap((e) => e.organizations));
			const allEnrollments = Object.values(enrollments).map((e) => ({
				...e,
				organizations: [...new Set([
					...e.organizations.filter((rid) => organizations.has(rid)),
					...(e.rid === enrollmentRid ? [...organizations.keys()].filter((rid) => !assigned.has(rid)) : []),
				])],
			}));
			const byId = new Map(allEnrollments.map((e) => [e.rid, e]));
			const current = byId.get(enrollmentRid);
			const byEnrollmentRid = (rid: string) => byId.get(rid);
			const byRid = (rid: string) => byEnrollmentRid(rid) ?? (rid.startsWith("ri.multipass..enrollment.") ? current : undefined);
			const byHost = (host: string) => allEnrollments.find((e) => e.hosts.includes(host));
			const byOrg = (rid: string) => allEnrollments.find((e) => e.organizations.includes(rid));
			const missing = () => resourceNotFound("Default:NotFound");
			if (method === "GET" && rest === "/enrollments/rids") return json({ rids: [...byId.keys()] });
			if (method === "GET" && rest === "/enrollments/by-auth-header") {
				const memberships = organizationsOf(currentUser().id);
				const eligible = (e: Enrollment) => !memberships.length || e.organizations.some((rid) => memberships.includes(rid));
				const host = byHost(url.hostname);
				const found = host && eligible(host) ? host : allEnrollments.find(eligible);
				return found ? json(found) : missing();
			}
			if (method === "GET" && seg[1] === "by-host") {
				const found = byHost(decodeURIComponent(seg[2] ?? "")) ??
					(allEnrollments.length === 1 && current?.hosts.length === 1 && current.hosts[0] === "localhost" ? current : undefined);
				return found ? json(found) : missing();
			}
			if (method === "GET" && seg[1] === "by-organization") {
				const found = byOrg(decodeURIComponent(seg[2] ?? ""));
				return found ? json(found) : missing();
			}
			if (method === "PUT") {
				const raw = await body();
				const rids = asList(Array.isArray(raw) ? raw : raw?.rids ?? raw?.enrollmentRids ?? raw?.organizationRids);
				const byRids = (find: (rid: string) => Enrollment | undefined, value: (e: Enrollment) => unknown) =>
					Object.fromEntries(rids.flatMap((rid) => {
						const found = find(rid);
						return found ? [[rid, value(found)]] : [];
					}));
				if (rest === "/enrollments/by-organizations")
					return json({ enrollments: byRids(byOrg, (e) => e) });
				if (rest === "/enrollments/by-rids")
					return json({ enrollments: byRids(byEnrollmentRid, (e) => e) });
				if (rest === "/enrollments/by-rids/organizations")
					return json({ organizationsByEnrollments: byRids(byEnrollmentRid, (e) => e.organizations.map((rid) => {
						const name = organizations.get(rid)?.name;
						return { orgRid: rid, organizationRid: rid, rid, name, displayName: name };
					})) });
				if (rest === "/enrollments/by-rids/platforms")
					return json({ platformsByEnrollment: byRids(byEnrollmentRid, () => productTraits().platforms) });
				if (rest === "/enrollments/by-organizations/platforms")
					return json({ platformsByOrganization: byRids(byOrg, () => productTraits().platforms) });
			}
			if (method === "GET" && (seg.length === 2 || (seg.length === 3 && seg[2] === "organizations"))) {
				const found = byRid(decodeURIComponent(seg[1]));
				if (!found) return missing();
				return json(seg.length === 2 ? found : { organizations: found.organizations });
			}
		}

		if (seg[0] === "domain")
			return (await import("./control-panel-domain")).default.handle(ctx);


		if (rest === "/control-panel/edge-settings")
			return method === "GET" ? edgeSettings() : json({ edgeModeEnabled: false });

		if (
			seg[0] === "organization-triaging" &&
			seg[1] === "providers" &&
			(seg[3] === "groups" || seg[3] === "users")
		) {
			if (!isAdminCaller()) return permissionDenied();
			const key = `${seg[2]}/${seg[3]}`;
			if (method === "PUT") {
				triageRules.set(key, await body());
				await saveTriageRules();
			}
			if (method === "DELETE") {
				triageRules.delete(key);
				await saveTriageRules();
			}
			if (method === "GET")
				return json(triageRules.get(key) ?? null);
			return json(null);
		}
		if (seg[0] === "scim" && seg[1] === "providers" && seg.length === 4) {
			const providerRid = decodeURIComponent(seg[2]);
			const provider = await getProvider(providerRid);
			if (!provider) return resourceNotFound("ControlPanel:NotFound", { providerRid });
			const key = `provider:${providerRid}`;
			const readStatus = async () => (await kvGet<{ enabled: boolean; enabledHosts: string[]; availableHosts: string[]; clientId: string | null; token?: string }>("scim", key)) ?? {
				enabled: false,
				enabledHosts: [],
				availableHosts: ["localhost"],
				clientId: null,
			};
			if (method === "GET" && seg[3] === "status") {
				const { token: _token, ...publicStatus } = await readStatus();
				return json(publicStatus);
			}
			if (!currentUser().isAdmin) return permissionDenied();
			const operation = seg[3];
			const rotate = method === "POST" && operation === "token";
			if (!rotate && method !== "PUT") return;
			const raw = (await body()) as { enabled?: boolean; host?: string; clientId?: string | null } | null;
			await migrate();
			return transaction(async () => {
				await pg`select pg_advisory_xact_lock(hashtext('scim'), hashtext(${key}))`;
				const status = await readStatus();
				if (rotate) status.token = crypto.randomUUID();
				else if (operation === "enabled" && typeof raw?.enabled === "boolean") status.enabled = raw.enabled;
				else if (operation === "clientId" && (typeof raw?.clientId === "string" || raw?.clientId === null)) status.clientId = raw.clientId;
				else if (operation === "enable-host" && typeof raw?.host === "string" && raw.host.trim()) status.enabledHosts = [...new Set([...status.enabledHosts, raw.host])];
				else if (operation === "disable-host" && typeof raw?.host === "string" && raw.host.trim()) status.enabledHosts = status.enabledHosts.filter((host) => host !== raw.host);
				else return invalidArgument();
				await kvSet("scim", key, status);
				return rotate ? json({ token: status.token }) : json(null);
			});
		}

		if (seg[0] === "authentication-provider") {
			if (seg[1] === "enrollment" && seg[3] === "creation-info")
				return json({
					maxAuthenticationProviders: 50,
					providerCount: (await listProviders()).length,
				});
			return controlPanelAuthenticationProvider.handle(ctx);
		}

		if (seg[0] === "admin") {
			if (method === "GET" && rest === "/admin/enrollment-creation-info")
				return json({
					enrollmentCreationAllowed: false,
					enableCreation: false,
					availableHosts: [],
					fileSystemMode: { type: "existingFileSystem" },
				});
			const compatible = await enrollmentAdminCompatibility.handle(ctx);
			if (compatible) return compatible;
			const match = rest.match(/^\/admin\/enrollment\/([^/]+)(?:\/(.*))?$/);
			if (match) {
				const rid = decodeURIComponent(match[1]);
				const sub = match[2] ?? "";
				if ((method === "GET" && (sub === "" || sub === "hosts")) ||
					(method === "PUT" && ["register-for-deletion", "unregister-for-deletion", "set-palantir-support-organization"].includes(sub))) {
					const { enrollments } = await readEnrollments();
					const found = Object.hasOwn(enrollments, rid) ? enrollments[rid] : undefined;
					if (method === "GET" && found) return json(sub === "hosts" ? found.hosts : found);
					if (method === "PUT" && !found) return isAdminCaller() ? json(null) : permissionDenied();
				}
			}
			return enrollmentManagement.handle(ctx);
		}

		if (seg[0] === "organizations") {
			if (rest === "/organizations" || rest === "/organizations/all")
				return json([await orgView()]);
			if (rest === "/organizations/current") return json(await orgView());
			if (seg.length === 2 && seg[1] === org.rid) return json(await orgView());
			if (seg[1] === org.rid && seg[2] === "settings" && seg.length === 3) {
				if (method === "PUT" || method === "POST") {
					if (!isAdminCaller()) return permissionDenied();
					const patch = (await body()) as Record<string, unknown>;
					if (patch && typeof patch === "object")
						Object.assign(orgSettings, patch);
				}
				return json(orgSettings);
			}
			if (seg[1] === org.rid && seg[2] === "users")
				return json({
					users: principals.filter((p) => p.type === "user").map(toUser),
				});
			if (seg[1] === org.rid && seg[2] === "groups")
				return json({
					groups: principals.filter((p) => p.type === "group").map(toGroup),
				});
		}

		if (rest === "/settings" || rest === "/organization/settings") {
			if (method === "PUT" || method === "POST") {
				if (!isAdminCaller()) return permissionDenied();
				const patch = (await body()) as Record<string, unknown>;
				if (patch && typeof patch === "object")
					Object.assign(orgSettings, patch);
			}
			return json(orgSettings);
		}

		if (seg[0] === "users") {
			const q = (
				url.searchParams.get("query") ??
				url.searchParams.get("q") ??
				""
			).toLowerCase();
			const users = principals
				.filter((p) => p.type === "user")
				.filter(
					(p) =>
						!q ||
						`${p.username} ${p.displayName} ${p.email}`
							.toLowerCase()
							.includes(q),
				);
			if (seg.length === 1)
				return json({ users: users.map(toUser), nextPageToken: null });
			const one = principals.find(
				(p) => p.type === "user" && (p.id === seg[1] || p.username === seg[1]),
			);
			if (one && seg.length === 2) return json(toUser(one));
			if (seg[1] === "current") return json(toUser(me));
		}

		if (seg[0] === "groups") {
			const q = (
				url.searchParams.get("query") ??
				url.searchParams.get("q") ??
				""
			).toLowerCase();
			const groups = principals
				.filter((p) => p.type === "group")
				.filter((p) => !q || p.displayName.toLowerCase().includes(q));
			if (seg.length === 1)
				return json({ groups: groups.map(toGroup), nextPageToken: null });
			const one = principals.find(
				(p) => p.type === "group" && (p.id === seg[1] || p.username === seg[1]),
			);
			if (one && seg.length === 2) return json(toGroup(one));
			if (one && seg[2] === "members")
				return json({
					users: principals.filter((p) => p.type === "user").map(toUser),
					nextPageToken: null,
				});
		}

		return undefined;
	},
};

const organizationAdministratorTypes = [
	"ADMIN",
	"GROUP",
	"MARKING_CATEGORY",
	"METADATA",
	"UNMARK",
	"USER",
	"VIEW_GROUP_MEMBERSHIP",
	"USE",
];

const { map: administratorOverrides, save: saveAdministratorOverrides } =
	await persistentMap<string, string[]>(
		"control-panel",
		"administrator-overrides",
	);
const { map: organizationGuestIds, save: saveOrganizationGuests } =
	await persistentMap<string, string[]>("control-panel", "organization-guests");
const markingIdOf = (organizationRid: string) => organizationRid.split(".").pop() as string;
const markingId = markingIdOf(org.rid);

const canAdministerMarkings = () => hasCurrentOrganizationRole("organization-marking-administrator");

export const resetOrganizationAdministrators = () => {
	administratorOverrides.clear();
	saveAdministratorOverrides();
	organizationGuestIds.clear();
	saveOrganizationGuests();
};

const effectiveAdministrators = async () => {
	const effective = new Map<string, string[]>();
	for (const u of await listUsers()) {
		if (u.directAdmin && u.status === "active")
			effective.set(u.id, organizationAdministratorTypes);
	}
	for (const g of await listGroups()) {
		if (g.orgAdmin) effective.set(g.id, organizationAdministratorTypes);
	}
	for (const [id, types] of administratorOverrides) {
		if (types.length) effective.set(id, types);
		else effective.delete(id);
	}
	return effective;
};

const principalType = (id: string) =>
	principals.find((p) => p.id === id)?.type === "group" ? "GROUP" : "USER";

const markingPermissionInfo = async () => {
	const permissions: Record<string, { principalId: string; principalType: string }[]> = {
		ADMINISTER: [],
		DECLASSIFY: [],
		USE: [],
	};
	for (const [id, types] of await effectiveAdministrators()) {
		const grant = { principalId: id, principalType: principalType(id) };
		if (types.includes("UNMARK")) permissions.DECLASSIFY.push(grant);
		if (types.includes("USE")) permissions.USE.push(grant);
	}
	return { permissions };
};

const orgMarking = () => ({
	id: markingId,
	categoryId: "organization",
	name: org.name,
	description: `Organization marking for ${org.name}`,
	categoryType: "CONJUNCTIVE",
	markingType: "MANDATORY",
	organizationRid: org.rid,
	created: { time: t0, userId: me.id },
});

const orgDescriptionKey = ["multipass-organizations", `description:${org.rid}`] as const;

const orgMetadata = async (organization = listOrganizations()[0]) => {
	const state = await organizationManagementState(organization.rid);
	return {
		organizationRid: organization.rid,
		displayName: state.displayName ?? organization.name,
		name: state.displayName ?? organization.name,
		enrollmentRid,
		markingId: organization.rid.split(".").pop(),
		description: state.description ?? (organization.rid === org.rid ? (await kvGet<string>(...orgDescriptionKey)) : null) ?? null,
		organizationType: "STANDARD",
	};
};

export const organizationMetadata: Service = {
	name: "control-panel-org-metadata",
	prefix: "/multipass/api/organizations",
	handle: async (ctx) => {
		const { path, method, body } = ctx;
		if (path === "/multipass/api/organizations/access")
			return (await import("./organization-permission")).default.handle(ctx);
		if (path === `/multipass/api/organizations/${org.rid}` && method === "PUT") {
			if (!(await mayEditOrganization(org.rid))) return permissionDenied();
			const raw = (await body()) as { description?: unknown };
			const updated = await (await import("./organization-management")).default.handle(ctx);
			if (updated && updated.status >= 400) return updated;
			await kvSet(...orgDescriptionKey, typeof raw?.description === "string" ? raw.description : "");
			return new Response(null, { status: 204 });
		}
		if (path === `/multipass/api/organizations/${org.rid}/administrators`) {
			if (method !== "POST") return undefined;
			if (!(await mayEditOrganization(org.rid))) return permissionDenied();
			const raw = (await body()) as {
				principalIdMap?: Record<string, unknown>;
			};
			const updated = await (await import("./organization-management")).default.handle(ctx);
			if (updated && updated.status >= 400) return updated;
			for (const [id, types] of Object.entries(raw?.principalIdMap ?? {}))
				administratorOverrides.set(id, asList(types));
			saveAdministratorOverrides();
			return new Response(null, { status: 204 });
		}
		const rest = path.slice("/multipass/api/organizations/v2".length);
		if (!path.startsWith("/multipass/api/organizations/v2/")) return undefined;
		const organizations = (await Promise.all(listOrganizations().map(async (organization) => ({ organization, state: await organizationManagementState(organization.rid) })))).filter(({ state }) => !state.deleted);
		if (rest === "/all" && (method === "PUT" || method === "POST"))
			return json(Object.fromEntries(await Promise.all(organizations.map(async ({ organization }) => [organization.rid, await orgMetadata(organization)]))));
		if (rest === "/metadatas" && method === "GET") {
			const pageSize = Math.min(100, Math.max(1, Number(ctx.url.searchParams.get("pageSize")) || 50));
			const offset = Math.max(0, Number(ctx.url.searchParams.get("pageToken")) || 0);
			const values = await Promise.all(organizations.slice(offset, offset + pageSize).map(({ organization }) => orgMetadata(organization)));
			return json({ values, nextPageToken: offset + pageSize < organizations.length ? String(offset + pageSize) : null });
		}
		if ((rest === "/metadata" || rest === "/metadata/marking") && method === "PUT") {
			const ids = asList(await body());
			return json(Object.fromEntries(await Promise.all(organizations.filter(({ organization }) => ids.includes(rest === "/metadata" ? organization.rid : organization.rid.split(".").pop() ?? "")).map(async ({ organization }) => [rest === "/metadata" ? organization.rid : organization.rid.split(".").pop(), await orgMetadata(organization)]))));
		}
		if (rest === "/permissions" && (method === "PUT" || method === "POST")) {
			const ids = asList(await body());
			return json(Object.fromEntries(await Promise.all(organizations.filter(({ organization }) => ids.includes(organization.rid)).map(async ({ organization, state }) => {
				const stored = organization.rid === org.rid ? { ...state.administrators, ...Object.fromEntries(await effectiveAdministrators()) } : state.administrators ?? {};
				const administrators = (await mayViewAdministrators(organization.rid, state.administrators)) ? stored : {};
				const canAdminister = await mayEditOrganization(organization.rid);
				return [organization.rid, { organizationRid: organization.rid, canAdminister, canView: canAdminister || organization.members.includes(currentUser().id), canEdit: canAdminister, administrators, crossOrganizationPermissions: state.crossOrganizationPermissions ?? {}, crossOrganizationPermissionsOnExistingOrganizations: state.crossOrganizationPermissions ?? {} }];
			}))));
		}
		return undefined;
	},
};

export const organizationMembers: Service = {
	name: "control-panel-org-members",
	prefix: "/multipass/api/authz/markings/access/organization-members",
	handle: async (ctx) => (await import("./markings")).default.handle(ctx),
};

export const organizationGuests: Service = {
	name: "control-panel-org-guests",
	prefix: "/multipass/api/authz/markings/access/organizations",
	handle: async ({ body }) => {
		const raw = (await body()) as { organizationRids?: unknown };
		const own = new Set([org.rid, ...organizationsOf(currentUser().id)]);
		const readable = listOrganizations().filter(({ rid }) => own.has(rid) || isAdminCaller()).map(({ rid }) => rid);
		return json({
			guests: Object.fromEntries(
				asList(raw?.organizationRids)
					.filter((r) => readable.includes(r))
					.map((r) => [
						r,
						(organizationGuestIds.get(r) ?? []).map((principalId) => ({
							principalId,
							principalType: principalType(principalId),
						})),
					]),
			),
		});
	},
};

export const markingAccessUpdate: Service = {
	name: "control-panel-marking-access-update",
	prefix: "/multipass/api/authz/markings/access/update",
	handle: async (ctx) => {
		if (ctx.method !== "POST") return undefined;
		const raw = await ctx.body();
		const changes = Array.isArray(raw) ? raw : [];
		const organizationByMarking = new Map(listOrganizations().map(({ rid }) => [markingIdOf(rid), rid]));
		const guestChanges = changes.filter((change) => organizationByMarking.has(change?.markingId));
		if (!guestChanges.length) return undefined;
		const canChange = (id: string) =>
			id === markingId ? canAdministerMarkings() : administersOrganization(organizationByMarking.get(id) ?? "");
		if (!guestChanges.every((change) => canChange(change.markingId))) return permissionDenied();
		const others = changes.filter((change) => !guestChanges.includes(change));
		if (others.length) {
			const { default: markings } = await import("./markings");
			const response = await markings.handle({ ...ctx, body: async () => others });
			if (!response?.ok) return response;
		}
		for (const change of guestChanges) {
			const organizationRid = organizationByMarking.get(change.markingId) as string;
			const revoked = new Set(asList(change.principalIdsToRevoke));
			const granted = [...(organizationGuestIds.get(organizationRid) ?? []), ...asList(change.principalIdsToGrant)];
			organizationGuestIds.set(organizationRid, [...new Set(granted)].filter((id) => !revoked.has(id)));
		}
		await saveOrganizationGuests();
		return new Response(null, { status: 204 });
	},
};

export const organizationMarking: Service = {
	name: "control-panel-org-marking",
	prefix: `/multipass/api/authz/markings/markings/${markingId}`,
	handle: async ({ path, method, body }) => {
		if (path !== `/multipass/api/authz/markings/markings/${markingId}`)
			return undefined;
		if (method === "PUT") {
			if (!canAdministerMarkings()) return permissionDenied();
			const raw = (await body()) as {
				permissionsToAdd?: Record<string, { principalId: string }[]>;
				permissionsToRemove?: Record<string, { principalId: string }[]>;
			};
			const typeOf = { DECLASSIFY: "UNMARK", USE: "USE" } as const;
			const current = await effectiveAdministrators();
			for (const [role, type] of Object.entries(typeOf)) {
				for (const g of raw?.permissionsToAdd?.[role] ?? []) {
					const types = new Set(current.get(g.principalId) ?? []);
					types.add(type);
					current.set(g.principalId, [...types]);
					administratorOverrides.set(g.principalId, [...types]);
					saveAdministratorOverrides();
				}
				for (const g of raw?.permissionsToRemove?.[role] ?? []) {
					const types = (current.get(g.principalId) ?? []).filter(
						(t) => t !== type,
					);
					current.set(g.principalId, types);
					administratorOverrides.set(g.principalId, types);
					saveAdministratorOverrides();
				}
			}
		} else if (method !== "GET") return undefined;
		return json({
			marking: orgMarking(),
			markingPermissionInfo: await markingPermissionInfo(),
		});
	},
};

const gid = (type: string, key: string) =>
	Buffer.from(`fossantir:${type}:${key}`).toString("base64");

const gqlCidrGroup = (
	id: string,
	groups: Record<string, CidrGroup> | undefined,
) => ({
	__typename: "IngressCidrGroup",
	_id: gid("IngressCidrGroup", id),
	id,
	cidrs: groups?.[id]?.cidrs ?? [],
	comment: groups?.[id]?.comment ?? null,
});

const enrollmentIngressNode = () => {
	const allow = ingressAllowlistOf(enrollmentRid);
	return {
		__typename: "EnrollmentIngressConfiguration",
		maxCidrsPerDomain: MAX_CIDRS_PER_DOMAIN,
		allowedCidrGroups: (allow?.allowedCidrGroups ?? []).map((id) =>
			gqlCidrGroup(id, allow?.groups),
		),
		allowedProxyProtocolCidrGroups: (
			allow?.allowedProxyProtocolCidrGroups ?? []
		).map((id) => gqlCidrGroup(id, allow?.groups)),
		allowedCountries: [],
	};
};

const enrollmentNode = () => ({
	__typename: "Enrollment",
	customDomainAvailabilityStatus: "NOT_AVAILABLE",
	ingressConfiguration: enrollmentIngressNode(),
	_id: gid("ControlPanelEnrollment", enrollmentRid),
	rid: enrollmentRid,
	name: defaultEnrollmentName,
	aipEnablementStatus: "ENABLED",
	organizationLimit: 50,
	customerOrganizationCount: 1,
	languageModelProjectRateLimits: [],
	customerDataStatus: { __typename: "EnrollmentCustomerDataStatus_Allowed" },
	permissions: {
		...Object.fromEntries(
			[
				"canViewEnrollmentLevelMonitoringViews",
				"canViewResourceManagementMetrics",
				"canViewUsageLabels",
				"canManageOrganizations",
				"canEditEnrollment",
				"canEditSubdomains",
			].map((k) => [k, true]),
		),
		__typename: "EnrollmentPermissions",
		_id: gid("EnrollmentPermissions", enrollmentRid),
	},
});

const userDirectoryRid = "ri.stargate..user-directory.fossantir";

const directoryUsers = (directoryRid: string) =>
	userSnapshot.map((p) => {
		const [givenName, ...rest] = (p.displayName || p.username).split(" ");
		return {
			__typename: "StargateUser",
			_id: gid("StargateUser", p.id),
			rid: `ri.stargate..user.${p.id}`,
			userDirectory: {
				__typename: "StargateUserDirectory",
				_id: gid("StargateUserDirectory", directoryRid),
				rid: directoryRid,
			},
			email: p.email,
			givenName,
			familyName: rest.join(" "),
			lastLoggedInAt: p.lastSeenAt,
			lastModifiedAt: {
				__typename: "StargateTimestamp",
				time: p.createdAt,
				user: { __typename: "User", _id: gid("User", me.id), id: me.id },
			},
			multipassUser: {
				__typename: "User",
				_id: gid("User", p.id),
				id: p.id,
				attributes: [
					{ key: "multipass:username", value: [p.username] },
					{ key: "fossantir:admin", value: [String(p.isAdmin)] },
				],
			},
			phone: null,
			state: p.status === "active" ? "USER_SIGNUP_COMPLETED" : "USER_DISABLED",
			stateInfo: { statusReason: null, statusDateTime: p.createdAt },
		};
	});

const stargateId = (rid: unknown) =>
	String(rid ?? "").replace("ri.stargate..user.", "");

const background = (job: Promise<unknown>) => {
	job.catch((e) => console.error(`[control-panel] ${(e as Error).message}`));
};

const userDirectory = (rid: string) => {
	const users = directoryUsers(rid);
	return {
		__typename: "StargateUserDirectory",
		_id: gid("StargateUserDirectory", rid),
		rid,
		createdAt: { __typename: "StargateTimestamp", time: t0 },
		userCount: users.length,
		emailAvailability: ({ email }: Record<string, unknown>) => {
			if (!currentUser().isAdmin) return null;
			const wanted = String(email ?? "").toLowerCase();
			return {
				__typename: "StargateEmailAvailability",
				...emailAvailability(email, users.some((user) => user.email.toLowerCase() === wanted)),
			};
		},
		usersV2: {
			__typename: "StargateUserPage",
			values: users,
			nextPageToken: null,
		},
		quotas: {
			__typename: "StargateUserDirectoryQuotas",
			maxUsers: {
				__typename: "LongEnrollmentQuota",
				status: "OK",
				usage: {
					__typename: "LongEnrollmentQuotaUsage_Exact",
					quotaValue: 1000,
					usage: users.length,
				},
			},
			maxUserPasskeys: 10,
			palantirActionsAllowed: false,
		},
		emailDomainRestrictions: {
			enabled: false,
			allowedDomains: [],
			constraints: { enabledToggle: true },
			lastModifiedAt: null,
		},
		inactivityConfig: {
			enabled: false,
			inactivityDays: 90,
			constraints: {
				__typename: "StargateInactivityConstraints_Optional",
				minDays: 30,
				maxDays: 365,
			},
			lastModifiedAt: null,
		},
		aaguidRestrictions: null,
	};
};

export const controlPanelResolvers: Record<
	string,
	(args: Record<string, unknown>) => unknown
> = {
	stargateUserDirectory: (args) =>
		userDirectory(String(args.rid ?? userDirectoryRid)),
	stargateIsPalantirUser: () => false,
	authenticationProvider: (args) => ({
		__typename: "AuthenticationProvider",
		_id: gid("AuthenticationProvider", String(args.rid)),
		rid: String(args.rid),
		stargateUserDirectory: userDirectory(userDirectoryRid),
	}),
	createStargateUser: (args) => {
		if (!currentUser().isAdmin) return null;
		const input = (args.createUserInput ?? {}) as Record<string, string>;
		const id = crypto.randomUUID();
		const email = String(input.email ?? "");
		const displayName = [input.givenName, input.familyName]
			.filter(Boolean)
			.join(" ");
		background(
			createUser({
				id,
				username: email.split("@")[0] || `user-${id.slice(0, 8)}`,
				email,
				displayName,
			}),
		);
		return {
			__typename: "StargateUser",
			_id: gid("StargateUser", id),
			rid: `ri.stargate..user.${id}`,
		};
	},
	updateStargateUser: (args) => {
		if (!currentUser().isAdmin) return null;
		const id = stargateId(args.userRid);
		const input = (args.stargateUpdateUserInput ?? {}) as Record<
			string,
			string
		>;
		const displayName = [input.givenName, input.familyName]
			.filter(Boolean)
			.join(" ");
		background(
			updateUser(id, {
				displayName: displayName || undefined,
				email: input.email,
			}),
		);
		return {
			__typename: "StargateUser",
			_id: gid("StargateUser", id),
			rid: `ri.stargate..user.${id}`,
		};
	},
	setStargateUserEnabledStatus: (args) => {
		if (!currentUser().isAdmin) return null;
		const id = stargateId(args.userRid);
		if (id !== currentUser().id)
			background(
				updateUser(id, { status: args.enabled ? "active" : "disabled" }),
			);
		return { state: args.enabled ? "USER_SIGNUP_COMPLETED" : "USER_DISABLED" };
	},
	resetStargateUserAccount: (args) => {
		if (!currentUser().isAdmin) return null;
		background(deleteUserSessions(stargateId(args.userRid)));
		return { state: "USER_SIGNUP_COMPLETED" };
	},
	deleteStargateUser: (args) => {
		if (!currentUser().isAdmin) return null;
		const id = stargateId(args.userRid);
		if (id !== currentUser().id) background(deleteUser(id));
		return true;
	},
	currentStargateUser: () =>
		directoryUsers(userDirectoryRid).find((u) => u.multipassUser.id === me.id),
	enrollment: (args) =>
		args.rid == null || args.rid === enrollmentRid ? enrollmentNode() : null,
};

export default svc;
