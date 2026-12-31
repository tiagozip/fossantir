import { createHash } from "node:crypto";
import { migrate, pg } from "../db";
import type { CurrentUser } from "./current-user";

export type AuditEvent = {
	action: string;
	outcome: "success" | "failure" | "denied";
	actor?: Pick<CurrentUser, "id" | "username" | "sessionId" | "tokenId">;
	authKind?: string;
	ip?: string;
	userAgent?: string;
	method?: string;
	path?: string;
	status?: number;
	rid?: string;
	detail?: Record<string, unknown>;
};

export type AuditRow = {
	id: number;
	ts: string;
	action: string;
	outcome: string;
	actorId: string | null;
	actorUsername: string | null;
	authKind: string | null;
	sessionId: string | null;
	tokenId: string | null;
	ip: string | null;
	userAgent: string | null;
	method: string | null;
	path: string | null;
	status: number | null;
	service: string | null;
	rid: string | null;
	detail: Record<string, unknown>;
	organization: string | null;
	prevHash: string | null;
	hash: string | null;
};

export type ChainReport =
	| {
			ok: true;
			checked: number;
			unchained: number;
			anchorId: number | null;
			headHash: string | null;
	  }
	| {
			ok: false;
			checked: number;
			brokenAt: number;
			reason: "hash" | "link" | "unhashed";
	  };

const RID = /ri\.[a-z0-9-]+\.[a-z0-9-]*\.[a-z0-9-]+\.[^\s/?#]+/i;
const QUIET = [
	"/assets/",
	"/patches/",
	"/fossantir-app/",
	"/login/fonts/",
	"/favicon.ico",
];
const READ_POST =
	/\/(bulk|batch|pagination|search|query|queries|load|lookup|resolve|check|preview|graphql|multiple|get[A-Za-z]*|list|authz\/batch\/operations|batch\/operations)(\/|$)/i;
const SENSITIVE_DETAIL = /pass|secret|token|key|authorization/i;
const CHAIN_LOCK = 7405001;

export const serviceOf = (path: string) => {
	const parts = path.split("/").filter(Boolean);
	if (parts[0] === "workspace") return `workspace/${parts[1] ?? ""}`;
	if (parts[0] === "fossantir") return `fossantir/${parts[1] ?? ""}`;
	return parts[0] ?? "";
};

export const ridOf = (path: string) => path.match(RID)?.[0];

const recordReads = () => process.env.FOSSANTIR_AUDIT_READS === "1";

const scrub = (detail: Record<string, unknown>) =>
	Object.fromEntries(
		Object.entries(detail).map(([key, value]) => [
			key,
			SENSITIVE_DETAIL.test(key) ? "[redacted]" : value,
		]),
	);

export const auditable = (method: string, path: string) => {
	if (QUIET.some((prefix) => path.startsWith(prefix))) return false;
	if (path.startsWith("/fossantir/api/audit-log")) return false;
	if (method === "GET" || method === "HEAD" || method === "OPTIONS")
		return recordReads();
	if (method === "POST" && READ_POST.test(path)) return recordReads();
	return true;
};

let chained: Promise<void> | undefined;

export const ensureChain = () => {
	chained ??= (async () => {
		await migrate();
		await pg`alter table audit_log add column if not exists prev_hash text, add column if not exists hash text`;
	})();
	return chained;
};

const sortKeys = (value: unknown): unknown => {
	if (Array.isArray(value)) return value.map(sortKeys);
	if (value === null || typeof value !== "object") return value;
	return Object.fromEntries(
		Object.keys(value)
			.sort()
			.map((key) => [key, sortKeys((value as Record<string, unknown>)[key])]),
	);
};

const seal = (prev: string, r: AuditRow) =>
	createHash("sha256")
		.update(
			JSON.stringify([
				prev,
				r.id,
				r.ts,
				r.action,
				r.outcome,
				r.actorId,
				r.actorUsername,
				r.authKind,
				r.sessionId,
				r.tokenId,
				r.ip,
				r.userAgent,
				r.method,
				r.path,
				r.status,
				r.service,
				r.rid,
				sortKeys(r.detail),
			]),
		)
		.digest("hex");

type OrganizationResolver = (actorId: string | undefined, rid: string | null) => {
	organization?: string;
	resourceOrganization?: string;
};

let resolveOrganization: OrganizationResolver = () => ({});

export const setAuditOrganizationResolver = (resolver: OrganizationResolver) => {
	resolveOrganization = resolver;
};

export const recordAudit = async (event: AuditEvent) => {
	try {
		await ensureChain();
		const path = event.path ?? null;
		const entry = {
			id: 0,
			ts: new Date().toISOString(),
			action: event.action,
			outcome: event.outcome,
			actorId: event.actor?.id ?? null,
			actorUsername: event.actor?.username ?? null,
			authKind: event.authKind ?? null,
			sessionId: event.actor?.sessionId ?? null,
			tokenId: event.actor?.tokenId ?? null,
			ip: event.ip ?? null,
			userAgent: event.userAgent?.slice(0, 300) ?? null,
			method: event.method ?? null,
			path,
			status: event.status ?? null,
			service: path ? serviceOf(path) : null,
			rid: event.rid ?? (path ? (ridOf(path) ?? null) : null),
			detail: scrub(event.detail ?? {}),
			organization: null as string | null,
			prevHash: null,
			hash: null,
		};
		const owned = resolveOrganization(event.actor?.id, entry.rid);
		entry.detail = {
			...entry.detail,
			...(owned.organization ? { organization: owned.organization } : {}),
			...(owned.resourceOrganization && owned.resourceOrganization !== owned.organization
				? { resourceOrganization: owned.resourceOrganization }
				: {}),
		};
		entry.organization = owned.organization ?? null;
		await pg.begin(async (tx) => {
			await tx`select pg_advisory_xact_lock(${CHAIN_LOCK})`;
			const [head] = await tx`select nextval('audit_log_id_seq') as id,
				(select hash from audit_log order by id desc limit 1) as prev`;
			const id = Number(head.id);
			const prev = (head.prev as string | null) ?? null;
			const sealed = { ...entry, id };
			const hash = seal(prev ?? "", sealed);
			await tx`insert into audit_log
				(id, ts, action, outcome, actor_id, actor_username, auth_kind, session_id, token_id, ip, user_agent, method, path, status, service, rid, detail, prev_hash, hash)
				values (${id}, ${new Date(sealed.ts)}, ${sealed.action}, ${sealed.outcome}, ${sealed.actorId}, ${sealed.actorUsername},
					${sealed.authKind}, ${sealed.sessionId}, ${sealed.tokenId}, ${sealed.ip}, ${sealed.userAgent}, ${sealed.method},
					${sealed.path}, ${sealed.status}, ${sealed.service}, ${sealed.rid}, ${sealed.detail as object}, ${prev}, ${hash})`;
		});
	} catch (error) {
		console.error("[audit] write failed", error);
	}
};

export const auditRequest = (
	req: Request,
	path: string,
	auth: { kind: string; user: CurrentUser },
	status: number | undefined,
	ip: string,
) => {
	const method = req.method.toUpperCase();
	if (status === undefined) return Promise.resolve();
	const denied = status === 401 || status === 403;
	if (!denied && !auditable(method, path)) return Promise.resolve();
	if (denied && QUIET.some((prefix) => path.startsWith(prefix)))
		return Promise.resolve();
	return recordAudit({
		action: `${method.toLowerCase()} ${serviceOf(path)}`,
		outcome: denied ? "denied" : status >= 400 ? "failure" : "success",
		actor: auth.user,
		authKind: auth.kind,
		ip,
		userAgent: req.headers.get("user-agent") ?? "",
		method,
		path,
		status,
	});
};

export type AuditQuery = {
	actor?: string;
	organization?: string;
	action?: string;
	outcome?: string;
	method?: string;
	service?: string;
	rid?: string;
	path?: string;
	since?: string;
	until?: string;
	before?: number;
	limit?: number;
};

const row = (r: Record<string, unknown>): AuditRow => ({
	id: Number(r.id),
	ts: new Date(r.ts as string).toISOString(),
	action: r.action as string,
	outcome: r.outcome as string,
	actorId: r.actor_id as string | null,
	actorUsername: r.actor_username as string | null,
	authKind: r.auth_kind as string | null,
	sessionId: r.session_id as string | null,
	tokenId: r.token_id as string | null,
	ip: r.ip as string | null,
	userAgent: r.user_agent as string | null,
	method: r.method as string | null,
	path: r.path as string | null,
	status: r.status as number | null,
	service: r.service as string | null,
	rid: r.rid as string | null,
	detail: (r.detail ?? {}) as Record<string, unknown>,
	organization: ((r.detail as Record<string, unknown> | null)?.organization as string | undefined) ?? null,
	prevHash: (r.prev_hash as string | null) ?? null,
	hash: (r.hash as string | null) ?? null,
});

const matching = (q: AuditQuery) => pg`where true
	${q.actor ? pg`and (actor_id = ${q.actor} or actor_username = ${q.actor})` : pg``}
	${q.organization ? pg`and (detail->>'organization' = ${q.organization} or detail->>'resourceOrganization' = ${q.organization})` : pg``}
	${q.action ? pg`and action = ${q.action}` : pg``}
	${q.outcome ? pg`and outcome = ${q.outcome}` : pg``}
	${q.method ? pg`and method = ${q.method.toUpperCase()}` : pg``}
	${q.service ? pg`and service = ${q.service}` : pg``}
	${q.rid ? pg`and rid = ${q.rid}` : pg``}
	${q.path ? pg`and path like ${`${q.path.replace(/[\\%_]/g, "\\$&")}%`}` : pg``}
	${q.since ? pg`and ts >= ${new Date(q.since)}` : pg``}
	${q.until ? pg`and ts <= ${new Date(q.until)}` : pg``}`;

export const queryAudit = async (q: AuditQuery) => {
	await ensureChain();
	const limit = Math.min(Math.max(q.limit ?? 100, 1), 1000);
	const rows = await pg`select * from audit_log ${matching(q)}
		${q.before ? pg`and id < ${q.before}` : pg``}
		order by id desc limit ${limit + 1}`;
	const page = rows.slice(0, limit).map(row);
	return {
		values: page,
		nextPageToken: rows.length > limit ? String(page[page.length - 1].id) : null,
	};
};

export const scanAudit = async (
	q: AuditQuery,
	visit: (entry: AuditRow) => boolean | undefined,
	batch = 1000,
) => {
	await ensureChain();
	let after = 0;
	for (;;) {
		const rows = await pg`select * from audit_log ${matching(q)}
			and id > ${after} order by id asc limit ${batch}`;
		for (const r of rows) {
			if (visit(row(r)) === false) return;
		}
		if (rows.length < batch) return;
		after = Number(rows[rows.length - 1].id);
	}
};

export const verifyChain = async (): Promise<ChainReport> => {
	let checked = 0;
	let unchained = 0;
	let anchorId: number | null = null;
	let prev: string | null = null;
	let failure = undefined as Extract<ChainReport, { ok: false }> | undefined;
	await scanAudit({}, (entry) => {
		if (entry.hash === null) {
			if (anchorId !== null) {
				failure = { ok: false, checked, brokenAt: entry.id, reason: "unhashed" };
				return false;
			}
			unchained++;
			return true;
		}
		if (anchorId === null) anchorId = entry.id;
		else if (entry.prevHash !== prev) {
			failure = { ok: false, checked, brokenAt: entry.id, reason: "link" };
			return false;
		}
		if (seal(entry.prevHash ?? "", entry) !== entry.hash) {
			failure = { ok: false, checked, brokenAt: entry.id, reason: "hash" };
			return false;
		}
		prev = entry.hash;
		checked++;
		return true;
	});
	if (failure) return failure;
	return { ok: true, checked, unchained, anchorId, headHash: prev };
};

export const pruneAudit = async (days: number) => {
	if (!(days > 0)) return 0;
	const gone =
		await pg`delete from audit_log where ts < now() - ${days} * interval '1 day' returning id`;
	return gone.length;
};

export const auditLogin = (
	req: Request,
	action: string,
	outcome: AuditEvent["outcome"],
	ip: string,
	who: { id?: string; username?: string; sessionId?: string },
	detail: Record<string, unknown> = {},
) =>
	recordAudit({
		action,
		outcome,
		actor: who.id
			? { id: who.id, username: who.username ?? "", sessionId: who.sessionId }
			: undefined,
		authKind: "login",
		ip,
		userAgent: req.headers.get("user-agent") ?? "",
		method: req.method,
		path: new URL(req.url).pathname,
		detail: who.id ? detail : { username: who.username, ...detail },
	});
