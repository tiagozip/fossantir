import { kvGet, pg } from "../db";
import { isAdminCaller, listOrganizations, organizationsOf, readabilityFor } from "../lib/access";
import { verifyPassword } from "../lib/accounts";
import { currentUser } from "../lib/current-user";
import { byRid, me, org, resources } from "../lib/store";
import { type Ctx, json, type Service } from "../router";
import {
	appliesToItems,
	filtersOf,
	hasType,
	inScope,
	itemsOf,
	matchesFilter,
} from "./_checkpoints-matchers";

type Config = {
	configRid: string;
	checkpointType?: string;
	locationType?: string;
	scopeRid?: unknown;
	promptLanguage: { checkpointTitle: string };
	[key: string]: unknown;
};
type Checkpoint = {
	checkpointRid: string;
	createdBy: string;
	createdAt: string;
	[key: string]: unknown;
};

const prefix = "/checkpoints/api";
const REAUTH_ID =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const checkpointSettings = () =>
	kvGet<{ recordTtlSeconds?: number; reviewableOrganizationRids?: string[] }>("checkpoints", "settings");
const recordTtlSeconds = async () => {
	const settings = await checkpointSettings();
	const value = Number(
		settings?.recordTtlSeconds ?? process.env.FOSSANTIR_CHECKPOINT_RECORD_TTL_SECONDS ?? 0,
	);
	return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
};
const DEFAULT_PAGE_SIZE = 100;
const MAX_PAGE_SIZE = 1000;
const notFound = (service: string, thing: string) =>
	json(
		{ errorCode: "NOT_FOUND", errorName: `${service}:${thing}NotFound` },
		{ status: 404 },
	);
const invalid = (service: string, name: string) =>
	json(
		{ errorCode: "INVALID_ARGUMENT", errorName: `${service}:${name}` },
		{ status: 400 },
	);
const classificationInferabilityStatus = {
	type: "uninferableClassifcation",
	uninferableClassifcation: "CBAC_NOT_ENABLED",
};

const CHECKPOINT_TYPES = [
	"CONTOUR_CREATE",
	"CONTOUR_EXPORT",
	"HUBBLE_EXPORT",
	"COMPASS_IMPORT",
	"COMPASS_EXPORT",
	"COMPASS_ADD_REFERENCE",
	"COMPASS_AUTHORIZE_MARKING_ON_PROJECT",
	"ADD_MARKING_TO_RESOURCE",
	"COMPASS_ADD_ROLE_GRANT",
	"COMPASS_REMOVE_REFERENCE",
	"COMPASS_REMOVE_AUTHORIZED_MARKING_FROM_PROJECT",
	"REMOVE_MARKING_FROM_RESOURCE",
	"COMPASS_REMOVE_ROLE_GRANT",
	"DATA_CONNECTION_SYNC_CREATE",
	"DATA_CONNECTION_SYNC_BULK_CREATE",
	"DATA_CONNECTION_SYNC_EDIT",
	"DATA_CONNECTION_SOURCE_SHARE",
	"LOGIN",
	"REPORT_EXPORT",
	"CIPHER_ENCRYPT",
	"CIPHER_DECRYPT",
	"ATTACHMENT_IMPORT",
	"ATTACHMENT_EXPORT",
	"SLATE_EXPORT",
	"NOTEPAD_EXPORT",
	"QUIVER_EXPORT",
	"DATA_LIFETIME_APPLY_RETENTION_POLICY",
	"FRONTEND_EXPORT",
	"BUILD_LOG_EXPORT",
	"CODE_REPOSITORY_LOG_EXPORT",
	"CODE_REPOSITORY_MODIFY_APPROVAL_POLICY",
	"CODE_REPOSITORY_MERGE_PULL_REQUEST",
	"CODE_REPOSITORY_BUILD",
	"CODE_WORKBOOK_BUILD",
	"SCHEDULE_CREATE",
	"SCHEDULE_MODIFY",
	"SCHEDULE_RUN",
	"SCHEDULE_DELETE",
	"RUN_BUILD",
	"MULTIPASS_TOKEN_CREATE",
	"MULTIPASS_ADD_GROUP_MEMBER",
	"MULTIPASS_ADD_GROUP_MANAGER",
	"MULTIPASS_ADD_MARKING_MEMBER",
	"MULTIPASS_REMOVE_GROUP_MEMBER",
	"MULTIPASS_REMOVE_GROUP_MANAGER",
	"MULTIPASS_REMOVE_MARKING_MEMBER",
	"MULTIPASS_UPDATE_GROUP_MEMBERSHIP_EXPIRATION_CONFIG",
	"MULTIPASS_UPDATE_GROUP_MEMBER_EXPIRY",
	"SCOPED_SESSION_SELECT",
	"CODE_WORKSPACE_LOG_EXPORT",
	"CODE_WORKSPACE_MOVE_DATA_FROM_FOUNDRY",
	"CODE_WORKSPACE_MOVE_DATA_TO_FOUNDRY",
	"MANAGE_CODE_WORKSPACE_DASHBOARD_DOWNLOADS",
	"NOTEPAD_MEDIA_IMPORT",
	"CONTOUR_DASHBOARD_EXPORT",
	"PACKAGE_PRODUCT",
	"NOTEPAD_WIDGET_SNAPSHOT",
	"MEDIA_SET_IMPORT",
	"MEDIA_SET_EXPORT",
	"UPGRADE_ASSISTANT_SUMMARY_EXPORT",
	"TABLES_REGISTRATION_AUTOMATIC",
	"TABLES_REGISTRATION_MANUAL",
	"DEV_CONSOLE_OPENAPI_SPECIFICATION_EXPORT",
	"DEV_CONSOLE_USAGE_EXPORT",
	"DEPLOY_PIPELINE",
	"PIPELINE_BUILDER_MERGE_PROPOSAL",
	"PIPELINE_BUILDER_MODIFY_APPROVAL_POLICY",
	"PIPELINE_BUILDER_ARCHIVE_BRANCHES",
	"PIPELINE_BUILDER_MODIFY_FALLBACK_BRANCHES",
	"MODEL_EXPORT",
	"THREADS_SESSION_EXPORT",
	"THREADS_SESSION_FILE_IMPORT",
	"AGENT_SESSION_EXPORT",
	"AGENT_SESSION_FILE_IMPORT",
	"USER_INTAKE_SUBMISSION_EXPORT",
	"FUNCTION_BACKED_EXPORT",
	"SUBMIT_ACTION",
	"START_WALKTHROUGH",
	"OBJECT_SET_EXPORT",
	"RESET_MFA_METHOD",
	"ISSUE_CREATE",
	"RECORD_FLOW_CAPTURE",
	"UPLOAD_DATA_TO_FLOW_CAPTURE",
	"EXPORT_FLOW_CAPTURE_ZIP",
	"INSIGHT_LOAD",
	"AIP_ANALYST_APP_LOAD",
	"AIP_ANALYST_WIDGET_LOAD",
	"AIP_ANALYST_IMPORT",
	"PEER_MANAGER_CDS_PAYLOAD_EXPORT",
	"PEER_MANAGER_OBJECT_TYPE_SCHEMAS_EXPORT",
	"AIP_ANALYST_EXPORT",
	"OBJECT_EXPLORER_SEARCH",
	"AIP_ANALYST_SAVE_ANALYSIS",
	"SYNC_MATRIX_FILE_EXPORT",
	"ROTATE_OAUTH_CLIENT_SECRET",
	"HIVEMIND_EXPORT",
	"CUSTOM_WIDGETS_ENABLE_CAMERA",
	"CUSTOM_WIDGETS_ENABLE_MICROPHONE",
	"CUSTOM_WIDGETS_ENABLE_ALLOW_DOWNLOADS",
	"CUSTOM_WIDGETS_ENABLE_ALLOW_MODALS",
	"GAIA_FILE_IMPORT",
	"GAIA_FILE_EXPORT",
	"AI_FDE_APP_LOAD",
] as const;

const functionalityCategoryFor = (type: string) => {
	if (type === "LOGIN") return "LOGIN";
	if (type.includes("EXPORT") || type.includes("DOWNLOAD")) return "DOWNLOAD";
	if (type.includes("IMPORT") || type.includes("UPLOAD")) return "UPLOAD";
	if (
		type.includes("MARKING") ||
		type.includes("ROLE") ||
		type.startsWith("MULTIPASS_") ||
		type.includes("MFA") ||
		type.includes("OAUTH") ||
		type.includes("SCOPED_SESSION")
	)
		return "MANAGE_SECURITY";
	return "OTHER";
};

const applicationCategoryFor = (type: string) => {
	if (type.startsWith("COMPASS_")) return "DATASETS_AND_FILES";
	if (
		type.startsWith("MULTIPASS_") ||
		type.startsWith("CIPHER_") ||
		type === "LOGIN" ||
		type.includes("MARKING") ||
		type.includes("OAUTH") ||
		type.includes("MFA") ||
		type.includes("SCOPED_SESSION")
	)
		return "SECURITY_AND_GOVERNANCE";
	if (type.startsWith("DATA_CONNECTION_")) return "DATA_CONNECTION";
	if (
		type.startsWith("CONTOUR_") ||
		type.startsWith("QUIVER_") ||
		type.startsWith("NOTEPAD_") ||
		type.startsWith("REPORT_")
	)
		return "ANALYTICS";
	if (
		type.startsWith("HUBBLE_") ||
		type.startsWith("SLATE_") ||
		type.startsWith("CUSTOM_WIDGETS_")
	)
		return "OPERATIONS";
	if (
		type.startsWith("OBJECT_") ||
		type === "SUBMIT_ACTION" ||
		type === "FUNCTION_BACKED_EXPORT"
	)
		return "ONTOLOGY";
	if (
		type.startsWith("PIPELINE_BUILDER_") ||
		type.startsWith("CODE_") ||
		type.startsWith("SCHEDULE_") ||
		type === "RUN_BUILD" ||
		type === "DEPLOY_PIPELINE"
	)
		return "DATA_INTEGRATION";
	if (
		type.startsWith("MODEL_") ||
		type.startsWith("AIP_") ||
		type.startsWith("AGENT_") ||
		type.startsWith("THREADS_") ||
		type.startsWith("AI_")
	)
		return "MODELING";
	if (type.includes("LOG_EXPORT")) return "LOGS";
	return "OTHER";
};

const typeSpecsResponse = (types: Iterable<string>) => ({
	types: Object.fromEntries(
		Array.from(types, (type) => [
			type,
			{
				type,
				compatibleScopes:
					type === "LOGIN" || type.startsWith("MULTIPASS_")
						? ["USER_SCOPED"]
						: ["USER_SCOPED", "RESOURCE_SCOPED"],
				compatibleMatchers: [
					"PRINCIPAL_MATCHER",
					"LOCATION_MATCHER",
					"MARKING_MATCHER",
				],
				compatibleJustifications: [
					"ACKNOWLEDGEMENT",
					"RESPONSE",
					"DROPDOWN",
					"DROPDOWN_V2",
					"REAUTHENTICATION",
				],
				compatibleItems: [],
				supportsFrequencyConfiguration: true,
				category: {
					functionality: [functionalityCategoryFor(type)],
					application: applicationCategoryFor(type),
				},
			},
		]),
	),
});

const wantsPage = (ctx: Ctx) =>
	ctx.req.headers.get("accept")?.includes("text/html") ?? false;

const REAUTH_ATTEMPTS = 5;
const REAUTH_WINDOW_MS = 5 * 60_000;
const reauthFailures = new Map<string, { count: number; resetAt: number }>();

const reauthLocked = (userId: string) => {
	const entry = reauthFailures.get(userId);
	return (
		!!entry && entry.resetAt > Date.now() && entry.count >= REAUTH_ATTEMPTS
	);
};

const reauthFailed = (userId: string) => {
	const entry = reauthFailures.get(userId);
	if (!entry || entry.resetAt < Date.now())
		reauthFailures.set(userId, {
			count: 1,
			resetAt: Date.now() + REAUTH_WINDOW_MS,
		});
	else entry.count++;
};

const sameOrigin = (ctx: Ctx) => {
	const origin = ctx.req.headers.get("origin");
	if (!origin) return ctx.req.headers.get("sec-fetch-site") !== "cross-site";
	return origin === ctx.url.origin;
};

const reauthError = (status: number, name: string, code: string) =>
	json(
		{
			errorCode: code,
			errorName: `CheckpointsReauthenticationService:${name}`,
		},
		{ status },
	);

const reauthPage = (
	id: string,
	hasPassword: boolean,
	providers: { id: string; name: string }[],
) => {
	const links = providers
		.map(
			(p) =>
				`<p><a href="/login/oidc/${encodeURIComponent(p.id)}?reauth=${id}">Continue with ${Bun.escapeHTML(p.name)}</a></p>`,
		)
		.join("");
	const form = hasPassword
		? `<p>Enter your fossantir password to complete this checkpoint.</p><form id="f"><input id="p" type="password" autocomplete="current-password" autofocus style="width:100%;padding:.4rem"><p id="m" style="color:#b00"></p><button>Reauthenticate</button></form><script>document.getElementById("f").onsubmit=async e=>{e.preventDefault();const r=await fetch(location.pathname,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({password:document.getElementById("p").value})});if(r.ok){document.body.innerHTML="<p>Reauthentication complete. You can close this window.</p>";window.close()}else document.getElementById("m").textContent=r.status===429?"Too many attempts, try again later.":"Wrong password."}</script>`
		: "";
	const body =
		form || links
			? `${form}${links ? `${hasPassword ? "<p>Or sign in again with your identity provider.</p>" : "<p>Sign in again with your identity provider to complete this checkpoint.</p>"}${links}` : ""}`
			: "<p>Your account has no way to reauthenticate here. Ask an admin to set a password.</p>";
	return new Response(
		`<!doctype html><meta charset="utf-8"><title>Reauthenticate</title><body style="font-family:sans-serif;max-width:24rem;margin:3rem auto"><h3>Confirm your identity</h3>${body}`,
		{
			status: 401,
			headers: {
				"content-type": "text/html; charset=utf-8",
				"x-reauthentication-id": id,
			},
		},
	);
};

const recordReauthentication = (id: string) =>
	pg`insert into checkpoint_reauthentications (reauthentication_id, user_id) values (${id}, ${currentUser().id})
		on conflict (reauthentication_id) do nothing`;

const canCompleteWithoutPassword = async () => {
	const [passwordCredential] =
		await pg`select 1 from password_credentials where user_id = ${currentUser().id}`;
	if (passwordCredential) return false;
	const [passkeyCredential] =
		await pg`select 1 from passkey_credentials where user_id = ${currentUser().id}`;
	return Boolean(passkeyCredential) && !(await linkedOidcProviders()).length;
};

const hasPassword = async () =>
	(await pg`select 1 from password_credentials where user_id = ${currentUser().id}`)
		.length > 0;

const linkedOidcProviders = async () =>
	(
		(await pg`select p.id, p.display_name from oidc_identities i join auth_providers p on p.id = i.provider_id
			where i.user_id = ${currentUser().id} and p.enabled and p.type = 'oidc' order by p.created_at`) as {
			id: string;
			display_name: string;
		}[]
	).map((p) => ({ id: p.id, name: p.display_name }));

const completeReauthentication = async (
	ctx: Ctx,
	id: string,
	password?: unknown,
) => {
	if (!REAUTH_ID.test(id))
		return invalid(
			"CheckpointsReauthenticationService",
			"InvalidReauthenticationId",
		);
	const user = currentUser();
	if (!user.sessionId)
		return reauthError(403, "InteractiveLoginRequired", "PERMISSION_DENIED");
	const taken =
		await pg`select user_id from checkpoint_reauthentications where reauthentication_id = ${id}`;
	if (taken[0] && taken[0].user_id !== user.id)
		return reauthError(
			403,
			"ReauthenticationOwnedByAnotherUser",
			"PERMISSION_DENIED",
		);
	let verified = !!taken[0];
	if (!verified && (await canCompleteWithoutPassword())) verified = true;
	if (!verified && typeof password === "string") {
		if (reauthLocked(user.id))
			return reauthError(429, "TooManyAttempts", "TIMEOUT");
		verified = !!(await verifyPassword(user.username, password));
		if (!verified) reauthFailed(user.id);
	}
	if (!verified) {
		if (typeof password !== "string" && wantsPage(ctx))
			return reauthPage(id, await hasPassword(), await linkedOidcProviders());
		return reauthError(401, "ReauthenticationRequired", "UNAUTHORIZED");
	}
	await recordReauthentication(id);
	if (ctx.method === "POST" || !wantsPage(ctx))
		return new Response(null, { status: 204 });
	return new Response(
		"<!doctype html><title>Reauthenticated</title><p>Reauthentication complete. You can close this window.</p><script>window.close()</script>",
		{ headers: { "content-type": "text/html; charset=utf-8" } },
	);
};

const pruneRecords = async () => {
	const ttl = await recordTtlSeconds();
	if (!ttl) return;
	await pg`delete from checkpoint_records where created_at < now() - make_interval(secs => ${ttl})`;
};

const recordVisibility = () => {
	const { id, isAdmin } = currentUser();
	if (isAdminCaller()) return () => true;
	const mine = new Set(organizationsOf(id));
	return (record: Checkpoint) =>
		record.createdBy === id ||
		(isAdmin && organizationsOf(String(record.createdBy)).some((rid) => mine.has(rid)));
};

const namespaceScopes = async () => {
	const rids = new Set<string>(
		resources
			.filter((resource) => resource.type === "compass-project")
			.map((resource) => resource.parent)
			.filter((rid): rid is string => byRid(rid ?? "")?.type === "compass-folder"),
	);
	for (const config of await configRows()) {
		const scope = config.scopeRid as
			| { type?: string; namespaceRid?: string }
			| undefined;
		if (scope?.type === "namespaceRid" && scope.namespaceRid)
			rids.add(scope.namespaceRid);
	}
	const readable = await readabilityFor();
	return [...rids].filter(readable).map((rid) => ({
		scopeRid: { type: "namespaceRid", namespaceRid: rid },
		displayName: byRid(rid)?.name ?? rid,
	}));
};

const migrateConfigs = async (
	operation: string,
	body: Record<string, unknown>,
) => {
	const organizationRid = body.organizationRid ?? body.orgRid ?? org.rid;
	if (organizationRid !== org.rid)
		return notFound("CheckpointsConfigurationService", "Organization");
	const login = operation === "runLoginMigration";
	const rows = (await configRows()).filter((config) => {
		if (config.scopeRid) return false;
		if (!login) return true;
		const type = JSON.stringify(config.checkpointType ?? "").toLowerCase();
		return type.includes("login");
	});
	for (const config of rows)
		await saveConfig({
			...config,
			scopeRid: { type: "organizationRid", organizationRid: org.rid },
		});
	return new Response(null, { status: 204 });
};

const configRows = async () =>
	(await pg`select config from checkpoint_configs order by seq`).map(
		(row: { config: Config }) => row.config,
	);

const configByRid = async (rid: unknown) =>
	typeof rid === "string"
		? ((await pg`select config from checkpoint_configs where rid = ${rid}`)[0]
				?.config as Config | undefined)
		: undefined;

const saveConfig = (config: Config) =>
	pg`insert into checkpoint_configs (rid, config) values (${config.configRid}, ${config})
		on conflict (rid) do update set config = excluded.config`;

const ridOf = (body: any) =>
	typeof body === "string"
		? body
		: (body?.rid ??
			body?.configRid ??
			body?.checkpointConfigRid ??
			body?.currentCheckpointConfigRid ??
			body?.config?.configRid);

const pageOf = <T>(values: T[], body: any) => {
	const offset = Number.parseInt(body?.pageToken ?? "0", 10);
	const start = Number.isNaN(offset) || offset < 0 ? 0 : offset;
	const requested = Number(body?.maxPageSize ?? body?.pageSize);
	const size =
		Number.isInteger(requested) && requested > 0
			? Math.min(requested, MAX_PAGE_SIZE)
			: DEFAULT_PAGE_SIZE;
	const end = start + size;
	return {
		values: values.slice(start, end),
		pageToken: end < values.length ? String(end) : null,
	};
};

const recordRequests = (body: any) => {
	const requests = body?.createCheckpointRequests ?? [];
	return Array.isArray(requests) ? requests : undefined;
};

const JUSTIFICATION_KINDS: Record<string, string[]> = {
	acknowledgementJustificationSpec: [
		"acknowledgementCheckpointJustification",
		"acknowledgementJustification",
	],
	responseJustificationSpec: [
		"responseCheckpointJustification",
		"responseJustification",
	],
	dropdownJustificationSpec: [
		"dropdownCheckpointJustification",
		"dropdownV2CheckpointJustification",
		"dropdownJustification",
	],
	reauthenticationJustificationSpec: [
		"reauthenticationCheckpointJustification",
		"reauthenticationJustification",
	],
};

const filled = (value: unknown) =>
	typeof value === "string" && value.trim().length > 0;

const justificationValid = async (kind: string, value: any) => {
	if (!value || typeof value !== "object") return false;
	if (kind.startsWith("acknowledgement")) return true;
	if (kind.startsWith("response")) return filled(value.response);
	if (kind.startsWith("dropdown")) {
		const options = value.selectedOptions ?? [value];
		return (
			Array.isArray(options) &&
			options.length > 0 &&
			options.every((option: any) =>
				filled(option?.selectedOption ?? option?.option ?? option),
			)
		);
	}
	const id = value.reauthenticationId;
	if (typeof id !== "string" || !REAUTH_ID.test(id)) return false;
	const rows =
		await pg`select 1 from checkpoint_reauthentications where reauthentication_id = ${id} and user_id = ${currentUser().id}`;
	return rows.length > 0;
};

const justified = async (config: Config, justifications: unknown) => {
	const specs = Array.isArray(config.justificationSpecs)
		? config.justificationSpecs
		: [];
	const given = Array.isArray(justifications) ? justifications : [];
	for (const spec of specs) {
		const kinds = JUSTIFICATION_KINDS[spec?.type];
		if (!kinds) continue;
		let ok = false;
		for (const entry of given) {
			if (!kinds.includes(entry?.type)) continue;
			if (await justificationValid(entry.type, entry[entry.type])) {
				ok = true;
				break;
			}
		}
		if (!ok) return false;
	}
	return true;
};

const EXPORT_JUSTIFICATION_WINDOW_MS = 10 * 60 * 1000;

const missingExportJustifications = async (
	checkpointType: unknown,
	resourceRid: string,
) => {
	const item = {
		type: "checkpointedResourceRid",
		checkpointedResourceRid: resourceRid,
	};
	const required = (await configRows()).filter(
		(config) =>
			typeof checkpointType === "string" &&
			hasType(config, checkpointType) &&
			Array.isArray(config.justificationSpecs) &&
			config.justificationSpecs.length > 0 &&
			appliesToItems(config, [item]),
	);
	if (required.length === 0) return [];
	const since = new Date(
		Date.now() - EXPORT_JUSTIFICATION_WINDOW_MS,
	).toISOString();
	const records = (
		await pg`select record from checkpoint_records where record->>'createdBy' = ${currentUser().id} and record->>'createdAt' >= ${since}`
	).map((row: { record: Checkpoint }) => row.record);
	return required
		.filter(
			(config) =>
				!records.some(
					(record: any) =>
						record.checkpointConfigRid === config.configRid &&
						Array.isArray(record.checkpointedItemIds) &&
						record.checkpointedItemIds.some(
							(id: any) =>
								id === resourceRid ||
								id?.checkpointedResourceRid === resourceRid,
						),
				),
		)
		.map((config) => config.configRid);
};

const createRecords = async (requests: any[]) => {
	const flat = requests.flat();
	if (flat.some((request) => !request || typeof request !== "object"))
		return invalid("CheckpointsServiceV1", "InvalidRequests");
	for (const request of flat) {
		if (!request.checkpointConfigRid) continue;
		const config = await configByRid(request.checkpointConfigRid);
		if (!config) return notFound("CheckpointsConfigurationService", "Config");
		if (!(await justified(config, request.justifications)))
			return invalid("CheckpointsServiceV1", "InvalidJustification");
	}
	const stamp = new Date().toISOString();
	const interactionRid = `ri.checkpoints.main.interaction.${crypto.randomUUID()}`;
	const result = requests.map((request) =>
		(Array.isArray(request) ? request : [request]).map(
			(input: Record<string, unknown>): Checkpoint => ({
				interactionRid,
				...input,
				checkpointRid: `ri.checkpoints.main.checkpoint.${crypto.randomUUID()}`,
				createdBy: me.id,
				createdAt: stamp,
			}),
		),
	);
	await pg.begin(async (tx) => {
		for (const record of result.flat())
			await tx`insert into checkpoint_records (rid, record) values (${record.checkpointRid}, ${record})`;
	});
	return result;
};

export default {
	name: "checkpoints",
	prefix,
	async handle(ctx: Ctx) {
		const path = ctx.path.slice(prefix.length);
		if (ctx.method === "GET") {
			if (path === "/checkpoints/reauthentication/isComplete") {
				const id = ctx.url.searchParams.get("reauthenticationId") ?? "";
				const rows =
					await pg`select 1 from checkpoint_reauthentications where reauthentication_id = ${id} and user_id = ${currentUser().id}`;
				return json({ isComplete: rows.length > 0 });
			}
			const complete = path.match(
				/^\/checkpoints\/reauthentication\/complete\/([^/]+)$/,
			);
			if (complete)
				return completeReauthentication(ctx, decodeURIComponent(complete[1]));
			if (path === "/checkpoints/getReviewableOrgs") {
				const caller = currentUser();
				const memberships = new Set(organizationsOf(caller.id));
				const allowed = (await checkpointSettings())?.reviewableOrganizationRids;
				return json({ organizationRids: listOrganizations().filter((organization) =>
					(organization.default || (caller.isAdmin && !memberships.size) || memberships.has(organization.rid)) &&
					(!allowed || allowed.includes(organization.rid)),
				).map((organization) => organization.rid) });
			}
			if (path === "/checkpoints/getIndexedRecordsTtl")
			{
				const ttl = await recordTtlSeconds();
				return json(ttl ? `PT${ttl}S` : null);
			}
			if (
				path === "/checkpoints/typeSpecs/getAllTypeSpecs" ||
				path === "/checkpoints/typeSpecs/getAllTypeSpecsV2"
			) {
				const types = new Set<string>(CHECKPOINT_TYPES);
				for (const { checkpointType } of await configRows()) {
					if (typeof checkpointType === "string" && checkpointType) types.add(checkpointType);
				}
				return json(typeSpecsResponse(types));
			}
			return undefined;
		}
		if (ctx.method !== "POST") return undefined;
		const body = (await ctx.body()) ?? {};
		const reauth = path.match(
			/^\/checkpoints\/reauthentication\/complete\/([^/]+)$/,
		);
		if (reauth) {
			if (!sameOrigin(ctx))
				return reauthError(403, "CrossSiteRefused", "PERMISSION_DENIED");
			return completeReauthentication(
				ctx,
				decodeURIComponent(reauth[1]),
				body.password,
			);
		}
		const operation = path.match(
			/^\/checkpoints\/configuration\/([^/]+)$/,
		)?.[1];
		if (operation) {
			if (/^(createConfigV[23]|editConfig(V2)?|deleteConfigs|runMigration|runLoginMigration)$/.test(operation) && !currentUser().isAdmin)
				return reauthError(403, "PermissionDenied", "PERMISSION_DENIED");
			if (/^createConfigV[23]$/.test(operation)) {
				const input = body.config ?? body.checkpointConfig ?? body;
				if (!input || typeof input !== "object" || Array.isArray(input))
					return invalid("CheckpointsConfigurationService", "InvalidConfig");
				const config: Config = {
					...input,
					configRid: `ri.checkpoints.main.config.${crypto.randomUUID()}`,
					promptLanguage: input.promptLanguage ?? {
						checkpointTitle: "Checkpoint",
					},
					createdBy: me.id,
				};
				await saveConfig(config);
				return json(
					operation === "createConfigV3"
						? { checkpointConfig: config, config }
						: config,
				);
			}
			if (/^(getConfigByRid(V2)?|editConfig(V2)?)$/.test(operation)) {
				const rid = ridOf(body);
				const config = await configByRid(rid);
				if (!config)
					return notFound("CheckpointsConfigurationService", "Config");
				if (operation.startsWith("get"))
					return json({ checkpointConfig: config });
				const patch = { ...(body.config ?? body.checkpointConfig ?? body) };
				delete patch.rid;
				delete patch.currentCheckpointConfigRid;
				const updated = { ...config, ...patch, configRid: rid };
				await saveConfig(updated);
				return json({ checkpointConfig: updated, ...updated });
			}
			if (operation === "deleteConfigs") {
				const rids = Array.isArray(body)
					? body
					: (body.configRids ?? body.checkpointConfigRids ?? []);
				if (!Array.isArray(rids))
					return invalid(
						"CheckpointsConfigurationService",
						"InvalidConfigRids",
					);
				const known = new Set(
					(
						await pg`select rid from checkpoint_configs where rid = any(${rids}::text[])`
					).map((row: { rid: string }) => row.rid),
				);
				if (rids.some((rid: string) => !known.has(rid)))
					return notFound("CheckpointsConfigurationService", "Config");
				await pg`delete from checkpoint_configs where rid = any(${rids}::text[])`;
				return new Response(null, { status: 204 });
			}
			if (
				/^(getConfigsV[345]|getConfigsWithBranches|getConfigsForChallengeV[34]|getAllConfigsV[34])$/.test(
					operation,
				)
			) {
				const items = itemsOf(body);
				const filtered = (await configRows()).filter(
					(config) =>
						hasType(config, body.checkpointType) &&
						(!body.locationType || config.locationType === body.locationType) &&
						inScope(config, body.scopeRid) &&
						(items.length === 0 || appliesToItems(config, items)),
				);
				const page = pageOf(filtered, body);
				const isV5 = operation === "getConfigsV5";
				return json({
					checkpointConfigs: page.values,
					...(isV5
						? {}
						: {
								values: page.values,
								pageToken: page.pageToken,
								nextPageToken: page.pageToken,
							}),
					classificationInferabilityStatus,
				});
			}
			if (/^batchGetConfigsV[45]$/.test(operation)) {
				const wanted = new Set<string>(
					body.configRids ?? body.checkpointConfigRids ?? body.rids ?? [],
				);
				const values = (await configRows()).filter((config) =>
					wanted.has(config.configRid),
				);
				return json({
					checkpointConfigs: values,
					values,
					nextPageToken: null,
					classificationInferabilityStatus,
				});
			}
			if (operation === "getConfigClassifications") {
				const requested = Array.isArray(body.configs) ? body.configs : [];
				const classifications: Record<string, unknown[]> = {};
				for (const config of await configRows()) {
					if (!requested.includes(config.configRid)) continue;
					classifications[config.configRid] = Array.isArray(config.classifications)
						? config.classifications
						: Array.isArray(config.classificationMarkings) ? config.classificationMarkings : [];
				}
				return json({ classifications, values: Object.entries(classifications), nextPageToken: null });
			}
			if (operation === "runMigration" || operation === "runLoginMigration")
				return migrateConfigs(operation, body);
			return undefined;
		}
		if (
			path === "/checkpoints/createCheckpoints" ||
			path === "/checkpoints/batchCreateCheckpoints" ||
			path === "/checkpoints/createCheckpointsWithChallenge"
		) {
			const challenge = path.endsWith("WithChallenge");
			const source = challenge ? body.createCheckpointsRequest : body;
			if (challenge && source == null) return json({ checkpoints: [] });
			const requests = recordRequests(source);
			if (!requests) return invalid("CheckpointsServiceV1", "InvalidRequests");
			await pruneRecords();
			const result = await createRecords(requests);
			if (result instanceof Response) return result;
			if (path.endsWith("batchCreateCheckpoints"))
				return json({
					checkpoints: result.map((checkpoints) => ({ checkpoints })),
				});
			return json({ checkpoints: result.flat() });
		}
		if (
			[
				"/checkpoints/getAll",
				"/checkpoints/getRecords",
				"/checkpoints/searchRecords",
			].includes(path)
		) {
			await pruneRecords();
			const filters = filtersOf(body);
			if (!filters) return invalid("CheckpointsServiceV1", "InvalidFilter");
			const wanted = body.checkpointRids ?? body.rids;
			if (wanted !== undefined && !Array.isArray(wanted))
				return invalid("CheckpointsServiceV1", "InvalidRids");
			const configs = new Map<string, Config>(
				(await configRows()).map((config) => [config.configRid, config]),
			);
			const visible = recordVisibility();
			const stored = (
				await pg`select record from checkpoint_records order by seq`
			)
				.map((row: { record: Checkpoint }) => row.record)
				.filter(
					(record: Checkpoint) =>
						visible(record) &&
						(!wanted || wanted.includes(record.checkpointRid)) &&
						filters.every((filter) => matchesFilter(record, filter, configs)),
				);
			const page = pageOf(stored, body);
			return json({
				checkpoints: page.values,
				records: page.values,
				values: page.values,
				nextPageToken: page.pageToken,
			});
		}
		if (path === "/checkpoints/getScopesForConfigOperations") {
			const operations: unknown[] = Array.isArray(body.operations) ? body.operations : [];
			const allowed = currentUser().isAdmin || operations.every((operation) => operation === "READ");
			const scopes = allowed
				? [
						...(body.scopeType === "RESOURCE_SCOPED"
							? []
							: [
									{
										scopeRid: { type: "organizationRid", organizationRid: org.rid },
										displayName: org.name,
									},
								]),
						...(body.scopeType === "USER_SCOPED" ? [] : await namespaceScopes()),
					]
				: [];
			return json({ scopes, values: scopes, nextPageToken: null });
		}
		if (path === "/checkpoints/export/checkExport") {
			if (body.exportedResourceRid && !byRid(body.exportedResourceRid))
				return notFound("ExportCheckpointService", "Resource");
			const missing =
				typeof body.exportedResourceRid === "string"
					? await missingExportJustifications(
							body.checkpointType,
							body.exportedResourceRid,
						)
					: [];
			if (missing.length > 0)
				return json({
					exportCheckResult: {
						type: "missingJustificationResult",
						missingJustificationResult: { checkpointConfigRids: missing },
					},
				});
			return json({
				exportCheckResult: { type: "allowedResult", allowedResult: {} },
			});
		}
		return undefined;
	},
} satisfies Service;
