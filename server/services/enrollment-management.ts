import { AccountError, createGroup, getUser, listGroups } from "../lib/accounts";
import { createOrganization, isAdminCaller, listOrganizations, organizationsOf } from "../lib/access";
import { saveState, state } from "../lib/compass-state";
import { appendPlan, changeApollo } from "../lib/apollo-store";
import { invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { editEnrollments, type Enrollment, type EnrollmentState, readEnrollments } from "../lib/enrollment-store";
import { flush, resources } from "../lib/store";
import { enrollmentRid as defaultRid } from "../lib/workspace-settings-store";
import { type Ctx, json, type Service } from "../router";
import { currentEnrollmentAccess, restoreEnrollmentAdministrator } from "./enrollment-permissions";
import { grantOrganizationAdministrator } from "./organization-management";

const prefix = "/control-panel/api/admin";
const missing = () => resourceNotFound("ControlPanel:NotFound");
const bad = (message: string) => invalidArgument("Default:InvalidArgument", { message });
const hostTaken = () => invalidArgument("ControlPanel:FoundryHostAlreadyUsed");
const empty = () => new Response(null, { status: 204 });
const array = (v: unknown): string[] => Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
const object = (v: unknown): Record<string, unknown> => v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {};
const all = (s: EnrollmentState) => Object.values(s.enrollments);
const forOrg = (s: EnrollmentState, rid: string) => all(s).find((e) => e.organizations.includes(rid));
const forHost = (s: EnrollmentState, host: string) => all(s).find((e) => e.hosts.includes(host));
const viewHosts = (e: Enrollment) => ({ enrollmentHosts: e.hosts, enrollmentDefaultHost: e.defaultHost, organizationHosts: e.organizationHosts });

const publicView = (e: Enrollment): Enrollment => ({ ...e, creationSettings: {}, deletionContextRid: null });
const visibleTo = async (e: Enrollment): Promise<Enrollment | undefined> => {
	if ((await currentEnrollmentAccess(e.rid)).canView) return e;
	const mine = organizationsOf(currentUser().id);
	const member = mine.length ? e.organizations.some((rid) => mine.includes(rid)) : e.rid === defaultRid;
	return member ? publicView(e) : undefined;
};
const readVisible = async (): Promise<EnrollmentState> => {
	const visible = await Promise.all(all(await readEnrollments()).map(visibleTo));
	return { enrollments: Object.fromEntries(visible.flatMap((e) => e ? [[e.rid, e]] : [])) };
};

const create = (s: EnrollmentState, input: Record<string, unknown>) => {
	const name = typeof input.name === "string" ? input.name.trim() : "";
	const host = typeof input.host === "string" ? input.host.trim() : "";
	if (!name || !host) return bad("name and host are required");
	if (forHost(s, host)) return hostTaken();
	const rid = `ri.control-panel.main.enrollment.${crypto.randomUUID()}`;
	const now = new Date().toISOString();
	const e: Enrollment = {
		rid, enrollmentRid: rid, name, hosts: [host], defaultHost: host, organizations: [], organizationHosts: {},
		defaultOrganization: null, palantirSupportOrganization: null, palantirSupportOrganizationRid: null,
		creationStatus: "CREATED", creationTime: now, createdAt: now, markedForDeletion: false,
		deletionContextRid: null, creationSettings: { ...input, name, host }, customerDataAllowed: true,
		restrictions: { applicationRestrictions: { type: "noRestrictions", noRestrictions: {} }, extensionRestrictions: { type: "noRestrictions", noRestrictions: {} } },
	};
	s.enrollments[rid] = e;
	return json(e);
};

const handle = async ({ path, method, body, url, req }: Ctx) => {
	const rest = path.slice(prefix.length);
	const get = method === "GET";
	const put = method === "PUT";
	const post = method === "POST";
	const supported = rest === "/customers" || rest.startsWith("/customers/") || rest === "/enrollment-rids" || rest === "/enrollment-by-auth-header" || rest === "/enrollment-creation-info" || rest.startsWith("/enrollment/") || rest.startsWith("/hosts/") || rest === "/move-organizations-and-hosts" || rest.startsWith("/organization/");
	if (!supported) return undefined;
	const isBatchLookup = rest === "/enrollment/infos" || rest === "/enrollment/organizations" || rest === "/enrollment/hosts";
	if (!get && !isBatchLookup && !isAdminCaller()) return permissionDenied();
	if (post && (rest === "/enrollment/create" || rest === "/enrollment/v2/create")) {
		const input = object(await body());
		return editEnrollments(async (s) => create(s, input));
	}
	if (post && /^\/organization\/[^/]+\/create-internal-group-with-administrative-permissions$/.test(rest)) {
		const rid = decodeURIComponent(rest.split("/")[2]);
		if (!listOrganizations().some((o) => o.rid === rid)) return missing();
		const name = url.searchParams.get("groupName")?.trim();
		if (!name) return bad("groupName is required");
		const group = await createGroup(name);
		await grantOrganizationAdministrator(rid, group.id);
		return json({ principalId: group.id, principalType: "GROUP", groupId: group.id });
	}
	if (put && rest === "/move-organizations-and-hosts") {
		const input = object(await body());
		const target = typeof input.targetEnrollmentRid === "string" ? input.targetEnrollmentRid : typeof input.destinationEnrollmentRid === "string" ? input.destinationEnrollmentRid : "";
		const orgs = array(input.organizationRids);
		const hosts = array(input.hosts);
		if (!target || (!orgs.length && !hosts.length)) return bad("targetEnrollmentRid and organizations or hosts are required");
		return editEnrollments(async (s) => {
			const dest = s.enrollments[target];
			if (!dest || orgs.some((o) => !forOrg(s, o)) || hosts.some((h) => !forHost(s, h))) return missing();
			for (const rid of orgs) {
				const source = forOrg(s, rid) as Enrollment;
				if (source === dest) continue;
				source.organizations = source.organizations.filter((o) => o !== rid);
				dest.organizations.push(rid);
				if (source.organizationHosts[rid]) { dest.organizationHosts[rid] = source.organizationHosts[rid]; delete source.organizationHosts[rid]; }
				if (source.defaultOrganization === rid) source.defaultOrganization = source.organizations[0] ?? null;
				if (source.palantirSupportOrganization === rid) {
					source.palantirSupportOrganization = null;
					source.palantirSupportOrganizationRid = null;
				}
				dest.defaultOrganization ??= rid;
			}
			for (const host of hosts) {
				const source = forHost(s, host) as Enrollment;
				if (source === dest) continue;
				if (Object.values(source.organizationHosts).some((h) => h.primaryHost === host || h.additionalHosts.includes(host))) return bad("host is still used by an organization");
				source.hosts = source.hosts.filter((h) => h !== host);
				if (source.defaultHost === host) source.defaultHost = source.hosts[0] ?? "";
				dest.hosts.push(host);
				dest.defaultHost ||= host;
			}
			if (Object.values(dest.organizationHosts).some((h) => !dest.hosts.includes(h.primaryHost) || h.additionalHosts.some((v) => !dest.hosts.includes(v)))) return bad("move the hosts used by the organizations as well");
			return empty();
		});
	}
	if (get && rest === "/enrollment-creation-info") {
		const state = await readVisible();
		return json({ enrollmentCreationAllowed: isAdminCaller(), enableCreation: isAdminCaller(), availableHosts: all(state).flatMap((e) => e.hosts), fileSystemMode: { type: "existingFileSystem" } });
	}
	if (get && rest === "/customers") return json(all(await readVisible()));
	if (get && rest === "/enrollment-rids") return json(Object.keys((await readVisible()).enrollments));
	if (get && rest === "/enrollment-by-auth-header") {
		const state = await readEnrollments();
		const host = (req.headers.get("x-forwarded-host") ?? url.hostname).split(":")[0];
		const found = forHost(state, host) ?? state.enrollments[defaultRid];
		return found ? json(await visibleTo(found) ?? publicView(found)) : missing();
	}
	if (get && rest.startsWith("/customers/")) {
		const found = (await readVisible()).enrollments[decodeURIComponent(rest.slice(11))];
		return found ? json(found) : missing();
	}
	if (get && /^\/hosts\/[^/]+\/enrollment-rid$/.test(rest)) {
		const found = forHost(await readVisible(), decodeURIComponent(rest.split("/")[2]));
		return found ? json(found.rid) : missing();
	}
	if (rest === "/enrollment/infos") {
		const state = await readVisible();
		if (get) return json({ enrollments: all(state) });
		if (put) return json(Object.fromEntries(array(await body()).filter((r) => state.enrollments[r]).map((r) => [r, state.enrollments[r]])));
	}
	if (put && rest === "/enrollment/organizations") {
		const state = await readVisible();
		return json(Object.fromEntries(array(await body()).flatMap((r) => { const e = forOrg(state, r); return e ? [[r, e.rid]] : []; })));
	}
	if (put && rest === "/enrollment/hosts") {
		const state = await readVisible();
		return json(Object.fromEntries(array(await body()).filter((r) => state.enrollments[r]).map((r) => [r, state.enrollments[r].hosts])));
	}
	if (get && /^\/enrollment\/org\/[^/]+$/.test(rest)) {
		const e = forOrg(await readVisible(), decodeURIComponent(rest.split("/")[3]));
		return e ? json(e.rid) : missing();
	}
	const match = rest.match(/^\/enrollment\/([^/]+)(?:\/(.*))?$/);
	if (!match) return undefined;
	const rid = decodeURIComponent(match[1]);
	const sub = match[2] ?? "";
	if (get) {
		const e = (await readVisible()).enrollments[rid];
		if (!e) return missing();
		if (sub === "hosts/v2") return json(viewHosts(e));
		if (sub === "creation-status") return json({ status: "COMPLETE", creationStatus: e.creationStatus });
		if (sub === "creation-settings" && !(await currentEnrollmentAccess(rid)).canView) return permissionDenied();
		if (sub === "creation-settings") return json({ ...e.creationSettings, name: e.name, hosts: e.hosts });
		if (sub === "customer-data-allowed") return json(e.customerDataAllowed);
		if (sub === "application-and-extension-restrictions") return json(e.restrictions);
		if (sub === "organization-creation-info") return json({ organizationCreationAllowed: isAdminCaller() && !e.markedForDeletion, customerOrganizationCount: e.organizations.filter((organization) => organization !== e.palantirSupportOrganizationRid).length });
		return undefined;
	}
	if (!put && !post) return undefined;
	const raw = await body();
	const input = object(raw);
	if (put && sub === "restore-enrollment-permissions") {
		if (!(await readEnrollments()).enrollments[rid]) return missing();
		const error = await restoreEnrollmentAdministrator(rid, input.principal);
		return error ?? empty();
	}
	if (put && sub === "restore-apollo-permissions") {
		const e = (await readEnrollments()).enrollments[rid];
		const p = object(input.principal);
		if (!e) return missing();
		if ((p.principalType !== "USER" && p.principalType !== "GROUP") || typeof p.principalId !== "string") return bad("principal is required");
		const restored = await changeApollo((apollo) => {
			const spaces = apollo.entities.filter((entity) => entity.productType === "ENROLLMENT_SPACE" && entity.config.enrollmentRid === rid);
			for (const entity of spaces) {
				const admins = Array.isArray(entity.config.admins) ? entity.config.admins : [];
				if (!admins.some((admin) => admin.principalId === p.principalId && admin.principalType === p.principalType)) entity.config.admins = [...admins, p];
			}
			return spaces.length;
		});
		return restored ? empty() : missing();
	}
	if (put && sub === "restore-organization-permissions") {
		const e = (await readEnrollments()).enrollments[rid];
		if (!e || typeof input.organizationRid !== "string" || !e.organizations.includes(input.organizationRid)) return missing();
		const p = object(input.principal);
		if ((p.principalType !== "USER" && p.principalType !== "GROUP") || typeof p.principalId !== "string") return bad("principal is required");
		const known = p.principalType === "USER" ? await getUser(p.principalId) : (await listGroups()).find((group) => group.id === p.principalId);
		if (!known) return missing();
		await grantOrganizationAdministrator(input.organizationRid, known.id);
		return empty();
	}
	return editEnrollments(async (s) => {
		const e = s.enrollments[rid];
		if (!e) return missing();
		if (put && sub === "") {
			const name = input.customerName ?? input.name;
			if (typeof name !== "string" || !name.trim()) return bad("customerName is required");
			e.name = name.trim();
			return json(e);
		}
		if (put && sub === "hosts") {
			const add = array(input.enrollmentHostsToAdd);
			const remove = array(input.enrollmentHostsToRemove);
			if (add.some((host) => { const owner = forHost(s, host); return owner && owner !== e; })) return hostTaken();
			const hosts = [...new Set([...e.hosts.filter((h) => !remove.includes(h)), ...add])];
			const updates = object(input.organizationHostsUpdates);
			const orgHosts = { ...e.organizationHosts };
			for (const [orgRid, value] of Object.entries(updates)) {
				if (!e.organizations.includes(orgRid)) return bad("organization does not belong to enrollment");
				const h = object(value);
				if (typeof h.primaryHost !== "string") return bad("primaryHost is required");
				orgHosts[orgRid] = { primaryHost: h.primaryHost, additionalHosts: array(h.additionalHosts) };
			}
			const used = new Set(Object.values(orgHosts).flatMap((h) => [h.primaryHost, ...h.additionalHosts]));
			const conflictingHosts = e.hosts.filter((host) => !hosts.includes(host) && used.has(host));
			if (conflictingHosts.length) return invalidArgument("ControlPanel:RemovedHostsInUse", { conflictingHosts });
			const defaultHost = typeof input.newEnrollmentDefaultHost === "string" ? input.newEnrollmentDefaultHost : (hosts.includes(e.defaultHost) ? e.defaultHost : hosts[0]);
			if (!defaultHost || !hosts.includes(defaultHost) || Object.values(orgHosts).some((h) => !hosts.includes(h.primaryHost) || h.additionalHosts.some((v) => !hosts.includes(v)))) return bad("default and organization hosts must belong to enrollment");
			e.hosts = hosts; e.defaultHost = defaultHost; e.organizationHosts = orgHosts;
			return empty();
		}
		if (put && sub === "register-for-deletion") { e.markedForDeletion = true; e.deletionContextRid = url.searchParams.get("deletionContextRid"); return empty(); }
		if (put && sub === "unregister-for-deletion") { e.markedForDeletion = false; e.deletionContextRid = null; return empty(); }
		if (put && sub === "set-palantir-support-organization") {
			const orgRid = typeof raw === "string" ? raw : input.organizationRid;
			if (typeof orgRid !== "string" || !e.organizations.includes(orgRid)) return bad("organization must belong to enrollment");
			e.palantirSupportOrganization = orgRid; e.palantirSupportOrganizationRid = orgRid; return empty();
		}
		if (post && (sub === "create-organization" || sub === "create-palantir-support-organization")) {
			if (e.markedForDeletion) return bad("enrollment is registered for deletion");
			const name = typeof input.name === "string" ? input.name.trim() : "";
			if (!name || (typeof input.host === "string" && !e.hosts.includes(input.host))) return bad("name and a valid host are required");
			if (listOrganizations().some((o) => o.name.toLowerCase() === name.toLowerCase())) return bad("organization name already exists");
			const organization = createOrganization(name);
			e.organizations.push(organization.rid); e.defaultOrganization ??= organization.rid;
			if (typeof input.host === "string" && input.host) e.organizationHosts[organization.rid] = { primaryHost: input.host, additionalHosts: [] };
			if (sub === "create-palantir-support-organization") { e.palantirSupportOrganization = organization.rid; e.palantirSupportOrganizationRid = organization.rid; }
			return json({ organizationRid: organization.rid });
		}
		const apolloMatch = sub.match(/^organization\/([^/]+)\/create-apollo-space$/);
		if (post && apolloMatch) {
			const orgRid = decodeURIComponent(apolloMatch[1]);
			if (!e.organizations.includes(orgRid)) return missing();
			const templateId = typeof input.templateId === "string" ? input.templateId : "default";
			const spaceId = `space-${crypto.randomUUID()}`;
			const environmentId = `environment-${crypto.randomUUID()}`;
			const playerId = `player-${crypto.randomUUID()}`;
			const entityId = `apollo-${spaceId}`;
			const plan = await changeApollo((apollo) => {
				const entity = { apolloEntityId: entityId, environmentId, playerId, productType: "ENROLLMENT_SPACE", status: "RUNNING" as const, generation: 1, config: { enrollmentRid: rid, organizationRid: orgRid, spaceId, templateId, admins: Array.isArray(input.admins) ? input.admins : [] } };
				apollo.entities.push(entity);
				return appendPlan(apollo, entity, "CREATE_SPACE");
			});
			e.creationSettings.apolloSpaces = [...(Array.isArray(e.creationSettings.apolloSpaces) ? e.creationSettings.apolloSpaces : []), spaceId];
			return json({ spaceId, environmentId, playerId, apolloEntityId: entityId, planRid: plan.planRid });
		}
		const orgMatch = sub.match(/^organization\/([^/]+)\/(assign|remove|create-private-namespace)$/);
		if (orgMatch) {
			const orgRid = decodeURIComponent(orgMatch[1]);
			if (!listOrganizations().some((o) => o.rid === orgRid)) return missing();
			if (post && orgMatch[2] === "create-private-namespace") {
				if (!e.organizations.includes(orgRid)) return missing();
				const now = new Date().toISOString();
				const namespaceRid = `ri.compass.main.folder.${crypto.randomUUID()}`;
				const organization = listOrganizations().find((o) => o.rid === orgRid);
				resources.push({ rid: namespaceRid, name: `${organization?.name ?? orgRid} namespace`, type: "compass-folder", parent: "ri.compass.main.folder.0", createdBy: currentUser().id, createdAt: now, updatedAt: now, organization: orgRid });
				const owners = Array.isArray(input.namespaceOwners) ? input.namespaceOwners : [];
				if (owners.length) {
					state.roleGrants[namespaceRid] = owners
						.map((p: Record<string, unknown>) => (p.principalType === "USER" || p.principalType === "GROUP") && typeof p.principalId === "string"
							? { role: "owner", principal: { type: p.principalType, id: p.principalId } }
							: null)
						.filter((g): g is NonNullable<typeof g> => Boolean(g));
					await saveState();
				}
				await flush();
				return json({ namespaceRid });
			}
			if (!put || orgMatch[2] === "create-private-namespace") return undefined;
			if (orgMatch[2] === "assign") {
				const existing = forOrg(s, orgRid);
				if (existing && existing !== e) return bad("organization already belongs to another enrollment");
				if (!e.organizations.includes(orgRid)) e.organizations.push(orgRid);
				e.defaultOrganization ??= orgRid;
			} else {
				if (!e.organizations.includes(orgRid)) return missing();
				e.organizations = e.organizations.filter((o) => o !== orgRid); delete e.organizationHosts[orgRid];
				if (e.defaultOrganization === orgRid) e.defaultOrganization = e.organizations[0] ?? null;
				if (e.palantirSupportOrganization === orgRid) { e.palantirSupportOrganization = null; e.palantirSupportOrganizationRid = null; }
			}
			return empty();
		}
		return undefined;
	});
};

export default {
	name: "enrollment-management",
	prefix,
	handle: async (ctx) => {
		try {
			return await handle(ctx);
		} catch (error) {
			if (!(error instanceof AccountError)) throw error;
			if (error.status === 404) return missing();
			return bad(error.message);
		}
	},
} satisfies Service;
