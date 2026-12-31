import { kvGet, kvSet, kvWriter } from "../db";
import { getUser, listUsers } from "../lib/accounts";
import { assertAccess, READ } from "../lib/access";
import { can } from "../lib/authz";
import { nextRunTimes, validTimeZone } from "../lib/cron";
import { currentUser } from "../lib/current-user";
import { sendMail } from "../lib/mailer";
import { type CommitInfo, onTransactionCommit, org } from "../lib/store";
import { addNotification } from "./notifications";
import { reports } from "./report";
import flow from "./flow";
import { json, type Service } from "../router";

const PREFIX = "/recipes/api";

type Resource = { rid: string; type?: string };

type Metadata = {
	associatedResources: Resource[];
	author: string;
	creationResource?: Resource;
	creationTime: string;
	description: string;
	expirationTime?: string;
	isPaused: boolean;
	isPublic: boolean;
	name: string;
	organization?: string;
};

type Workflow = {
	rid: string;
	metadata: Metadata;
	schedule: unknown;
	units: Unit[];
	type: "basic";
};

type Unit = { type: string; [key: string]: unknown };

type Run = {
	id: number;
	status: { type: string; [key: string]: unknown };
	timestamp: string;
};

type Change = {
	id: number;
	author: string;
	timestamp: string;
	type: string;
};

type Stored = {
	workflow: Workflow;
	muted: string[];
	runs: Run[];
	changes: Change[];
	lastScheduled?: string;
};

const stored =
	(await kvGet<Record<string, Stored>>("recipes", "workflows").catch(
		() => undefined,
	)) ?? {};
const workflows = new Map<string, Stored>(Object.entries(stored));
const save = kvWriter("recipes", "workflows", () =>
	Object.fromEntries(workflows),
);

const capabilities = [
	"RENDER_RESOURCES",
	"MONITOR_OBJECT_SET",
	"MONITOR_TIMESERIES",
	"EMAIL_DATA",
];

const error = (status: number, errorCode: string, errorName: string) =>
	json(
		{
			errorCode,
			errorName,
			errorInstanceId: crypto.randomUUID(),
			parameters: {},
		},
		{ status },
	);

const notFound = () => error(404, "NOT_FOUND", "Recipes:WorkflowNotFound");
const invalid = (name: string) =>
	error(400, "INVALID_ARGUMENT", `Recipes:${name}`);
const forbidden = () =>
	error(403, "PERMISSION_DENIED", "Recipes:PermissionDenied");

const unitResources = (unit: Unit): Resource[] => {
	const body = unit[unit.type] as Record<string, unknown> | undefined;
	if (!body) return [];
	const out: Resource[] = [];
	const dataset = body.dataset as { rid?: unknown } | undefined;
	if (typeof dataset?.rid === "string") out.push({ rid: dataset.rid });
	const attachments = Array.isArray(body.attachments) ? body.attachments : [];
	for (const a of attachments as Unit[]) {
		const id = (a?.[a.type] as { id?: unknown } | undefined)?.id;
		if (typeof id === "string") out.push({ rid: id });
	}
	return out;
};

const unitRecipients = (unit: Unit): string[] => {
	const body = unit[unit.type] as Record<string, unknown> | undefined;
	if (!body) return [];
	if (Array.isArray(body.recipients))
		return body.recipients.filter((r): r is string => typeof r === "string");
	return typeof body.assignee === "string" ? [body.assignee] : [];
};

const ridType = (rid: string) => {
	const [, service, , type] = rid.split(".");
	if (service === "foundry" && type === "dataset") return "DATASET";
	if (service === "report") return "REPORT";
	if (service === "quiver") return "QUIVER_ANALYSIS";
	if (service === "notepad") return "NOTEPAD";
	if (service === "contour") return "CONTOUR_DASHBOARD";
	if (type === "versioned-object-set") return "VERSIONED_OBJECT_SET";
	if (type === "object-set") return "OBJECT_SET";
	return undefined;
};

const associated = (units: Unit[], creation?: Resource) => {
	const rids = new Set<string>();
	if (creation?.rid) rids.add(creation.rid);
	for (const unit of units) for (const r of unitResources(unit)) rids.add(r.rid);
	return [...rids].map((rid) => {
		const type = ridType(rid);
		return type ? { rid, type } : { rid };
	});
};

const recipients = (w: Workflow) => new Set(w.units.flatMap(unitRecipients));

const isSubscriber = (w: Workflow, userId: string) => {
	const r = recipients(w);
	return r.has(userId) || r.has("__EVERYONE__");
};

const canView = (s: Stored, userId: string) =>
	s.workflow.metadata.isPublic ||
	s.workflow.metadata.author === userId ||
	isSubscriber(s.workflow, userId) ||
	currentUser().isAdmin;

const canEdit = (s: Stored, userId: string) =>
	s.workflow.metadata.author === userId || currentUser().isAdmin;

const isExpired = (w: Workflow) =>
	Boolean(
		w.metadata.expirationTime &&
			new Date(w.metadata.expirationTime).getTime() < Date.now(),
	);

const view = (s: Stored) => {
	const userId = currentUser().id;
	return {
		workflow: s.workflow,
		isMuted: s.muted.includes(userId),
		isSubscriber: isSubscriber(s.workflow, userId),
		isExpired: isExpired(s.workflow),
	};
};

type Request = {
	associatedResources?: Resource[];
	creationResource?: Resource;
	description?: string;
	expirationTime?: string;
	name?: string;
	schedule?: unknown;
	units?: Unit[];
	organization?: string;
};

const validate = (body: Request) => {
	if (typeof body?.name !== "string" || !body.name.trim())
		return "InvalidWorkflowName";
	if (!Array.isArray(body.units) || !body.units.length) return "InvalidUnits";
	if (body.units.some((u) => typeof u?.type !== "string"))
		return "InvalidUnits";
	if (!body.schedule || typeof body.schedule !== "object")
		return "InvalidSchedule";
	return undefined;
};

const change = (s: Stored, type: string) => {
	s.changes.unshift({
		id: s.changes.length + 1,
		author: currentUser().id,
		timestamp: new Date().toISOString(),
		type,
	});
};

const assertReadable = async (body: Request) => {
	const schedule = body.schedule as { eventBased?: { datasetUpdate?: { datasetRid?: unknown } } } | undefined;
	const rids = [
		...associated(body.units as Unit[], body.creationResource).map((resource) => resource.rid),
		schedule?.eventBased?.datasetUpdate?.datasetRid,
	].filter((rid): rid is string => typeof rid === "string");
	for (const rid of new Set(rids)) await assertAccess(rid, READ);
};

const create = (body: Request) => {
	const rid = `ri.recipes.main.workflow.${crypto.randomUUID()}`;
	const units = body.units as Unit[];
	const s: Stored = {
		workflow: {
			rid,
			type: "basic",
			schedule: body.schedule,
			units,
			metadata: {
				associatedResources: associated(units, body.creationResource),
				author: currentUser().id,
				...(body.creationResource
					? { creationResource: body.creationResource }
					: {}),
				creationTime: new Date().toISOString(),
				description: body.description ?? "",
				...(body.expirationTime ? { expirationTime: body.expirationTime } : {}),
				isPaused: false,
				isPublic: !body.creationResource,
				name: body.name as string,
				organization: body.organization ?? org.rid,
			},
		},
		muted: [],
		runs: [],
		changes: [],
		lastScheduled: new Date().toISOString(),
	};
	change(s, "created");
	workflows.set(rid, s);
	save();
	return s;
};

const edit = (s: Stored, body: Request) => {
	const units = body.units as Unit[];
	const creation = s.workflow.metadata.creationResource;
	const { expirationTime: _, ...rest } = s.workflow.metadata;
	s.workflow = {
		...s.workflow,
		schedule: body.schedule,
		units,
		metadata: {
			...rest,
			associatedResources: associated(units, creation),
			description: body.description ?? "",
			...(body.expirationTime ? { expirationTime: body.expirationTime } : {}),
			name: body.name as string,
		},
	};
	change(s, "edited");
	save();
	return s;
};

const unitText = (unit: Record<string, unknown>) => {
	const body = Array.isArray(unit?.body) ? (unit.body as Unit[]) : [];
	return body
		.map((c) => {
			const v = c?.[c?.type] as Record<string, unknown> | undefined;
			if (c?.type === "paragraph") return String(v?.text ?? "");
			if (c?.type === "button") return `${v?.text ?? ""}: ${safeLink(v?.link) ?? ""}`;
			return "";
		})
		.filter(Boolean)
		.join("\n\n");
};

const safeLink = (value: unknown) => {
	if (typeof value !== "string" || !value.trim()) return undefined;
	const link = value.trim();
	if (/^https?:\/\//i.test(link)) return link;
	return /^\/[^/\\]/.test(link) ? link : undefined;
};

const notificationData = (
	w: Workflow,
	type: string,
	body: Record<string, unknown>,
) => {
	if (type === "notification") {
		const buttonLink = safeLink(body.buttonLink);
		return {
			title: String(body.title ?? w.metadata.name),
			bodyText: String(body.bodyText ?? ""),
			...(buttonLink
				? {
						buttonParameters: {
							buttonLink,
							buttonText: String(body.buttonText ?? "Open"),
						},
					}
				: {}),
		};
	}
	const parts = Array.isArray(body.body) ? (body.body as Unit[]) : [];
	const button = parts.find((c) => c?.type === "button")?.button as
		| { link?: string; text?: string }
		| undefined;
	return {
		title: String(body.subject || w.metadata.name),
		bodyText: parts
			.filter((c) => c?.type === "paragraph")
			.map((c) => String((c.paragraph as { text?: unknown })?.text ?? ""))
			.join("\n"),
		...(safeLink(button?.link)
			? {
					buttonParameters: {
						buttonLink: safeLink(button?.link) as string,
						buttonText: button?.text ?? "Open",
					},
				}
			: {}),
	};
};

const resolveRecipients = async (ids: string[]) => {
	if (ids.includes("__EVERYONE__")) return listUsers();
	return Promise.all(
		ids.map(async (id) => (await getUser(id)) ?? { id, email: "" }),
	);
};

const reportText = async (unit: Unit, author: string) => {
	const body = (unit[unit.type] ?? {}) as Record<string, unknown>;
	const attachments = Array.isArray(body.attachments) ? (body.attachments as Unit[]) : [];
	return (await Promise.all(attachments.map(async (attachment) => {
		if (attachment.type !== "report") return [];
		const reference = attachment.report as { id?: unknown } | undefined;
		if (typeof reference?.id !== "string") return [];
		const report = reports.get(reference.id);
		if (!report) throw new Error(`Report ${reference.id} does not exist`);
		if (!(await can(author, reference.id, "report:export"))) throw new Error(`Report ${reference.id} export denied`);
		const content = report.state.layout.rowOrder.flatMap((rowId) => {
			const row = report.state.layout.rows[rowId];
			return (row?.widgetOrder ?? []).flatMap((widgetId) => {
				const widget = report.state.widgets[widgetId];
				if (!widget) return [];
				if (widget.type === "TEXT") {
					const text = (widget.state as { contentV2?: { ops?: { insert?: unknown }[] } }).contentV2?.ops
						?.map((operation) => typeof operation.insert === "string" ? operation.insert : "")
						.join("")
						.trim();
					return text ? [text] : [];
				}
				if (widget.type === "TABLE") {
					const table = widget.state as { data?: unknown[][] };
					return Array.isArray(table.data) ? [table.data.map((row) => row.join(" | ")).join("\n")] : [];
				}
				return [];
			});
		});
		return [`Report: ${report.title}`, ...content];
	}))).flat().join("\n\n");
};

const deliver = async (s: Stored, reason: string) => {
	const w = s.workflow;
	let sent = 0;
	for (const unit of w.units) {
		const body = (unit[unit.type] ?? {}) as Record<string, unknown>;
		const rendered = unit.type === "email" ? await reportText(unit, w.metadata.author) : "";
		const users = (await resolveRecipients(unitRecipients(unit))).filter(
			(u) => !s.muted.includes(u.id),
		);
		for (const user of users) {
			await addNotification(
				user.id,
				"recipes:notification:v1",
				{ data: notificationData(w, unit.type, body), workflowId: w.rid, reason },
				{ rid: w.rid },
				null,
				w.metadata.author,
			);
			sent += 1;
			if (unit.type === "email" && user.email) {
				const text = [unitText(body), rendered].filter(Boolean).join("\n\n");
				await sendMail({
					to: user.email,
					subject: String(body.subject || w.metadata.name),
					text: text || w.metadata.description || w.metadata.name,
				});
			}
		}
	}
	return sent;
};

const execute = async (s: Stored, reason = "MANUAL") => {
	const timestamp = new Date().toISOString();
	const id = (s.runs[0]?.id ?? 0) + 1;
	const skipped = s.workflow.metadata.isPaused || isExpired(s.workflow);
	const status = skipped
		? {
				type: "skipped",
				skipped: { reason: s.workflow.metadata.isPaused ? "PAUSED" : "EXPIRED" },
			}
		: { type: "success", success: { exceptions: [] } };
	s.runs.unshift({ id, status, timestamp });
	s.runs.length = Math.min(s.runs.length, 100);
	save();
	if (skipped) return 0;
	return deliver(s, reason).catch((error) => {
		console.error("[recipes] delivery failed", error);
		return 0;
	});
};

type Cadence = {
	cadence?: {
		type?: string;
		weekBased?: { dayOfWeek?: string; timesOfDay?: string[] };
	};
	start?: string;
	zoneDisplayString?: string;
};

const dueSince = (schedule: unknown, since: Date, now: Date) => {
	const sch = schedule as {
		type?: string;
		timeBased?: { type?: string; repeating?: Cadence[] };
	};
	if (sch?.type !== "timeBased" || sch.timeBased?.type !== "repeating")
		return false;
	return (sch.timeBased.repeating ?? []).some((entry) => {
		const week = entry?.cadence?.weekBased;
		if (entry?.cadence?.type !== "weekBased" || !week?.dayOfWeek) return false;
		const zone =
			entry.zoneDisplayString && validTimeZone(entry.zoneDisplayString)
				? entry.zoneDisplayString
				: "UTC";
		const start = entry.start ? new Date(entry.start) : since;
		const from = start > since ? start : since;
		return (week.timesOfDay ?? []).some((time) => {
			const [h, m] = time.split(":").map(Number);
			if (Number.isNaN(h) || Number.isNaN(m)) return false;
			const expr = `${m} ${h} * * ${week.dayOfWeek?.slice(0, 3)}`;
			const [next] = nextRunTimes(expr, zone, 1, from);
			return Boolean(next && next <= now);
		});
	});
};

export const tickRecipes = async (now = new Date()) => {
	let fired = 0;
	for (const s of workflows.values()) {
		if (!s.lastScheduled) {
			s.lastScheduled = now.toISOString();
			save();
			continue;
		}
		if (!dueSince(s.workflow.schedule, new Date(s.lastScheduled), now))
			continue;
		s.lastScheduled = now.toISOString();
		await execute(s, "SCHEDULE");
		fired += 1;
	}
	return fired;
};

export const fireDatasetUpdate = async (
	datasetRid: string,
	info: CommitInfo = {},
) => {
	let fired = 0;
	for (const s of workflows.values()) {
		const sch = s.workflow.schedule as {
			type?: string;
			eventBased?: {
				type?: string;
				datasetUpdate?: {
					datasetRid?: string;
					branch?: string;
					transactionTypes?: string[];
				};
			};
		};
		const update = sch?.eventBased?.datasetUpdate;
		if (
			sch?.type !== "eventBased" ||
			sch.eventBased?.type !== "datasetUpdate" ||
			update?.datasetRid !== datasetRid
		)
			continue;
		if (update.branch && info.branch && update.branch !== info.branch)
			continue;
		if (
			update.transactionTypes?.length &&
			info.transactionType &&
			!update.transactionTypes.includes(info.transactionType)
		)
			continue;
		await execute(s, "DATASET_UPDATE");
		fired += 1;
	}
	return fired;
};

onTransactionCommit((datasetRid, info) => {
	void fireDatasetUpdate(datasetRid, info);
});

setInterval(() => {
	void tickRecipes();
}, 30000).unref();

const matches = (query: unknown, w: Workflow): boolean => {
	if (!query || typeof query !== "object") return true;
	const q = query as { type?: string; [key: string]: unknown };
	const rids = w.metadata.associatedResources.map((r) => r.rid);
	if (q.type === "terms") {
		const t = q.terms as { field?: string; values?: unknown[] };
		const values = (t?.values ?? []).map(String);
		if (t?.field === "associatedResources")
			return rids.some((rid) => values.includes(rid));
		if (t?.field === "author") return values.includes(w.metadata.author);
		if (t?.field === "rid") return values.includes(w.rid);
		return false;
	}
	if (q.type === "wildcard") {
		const t = q.wildcard as { field?: string; value?: string };
		if (t?.field !== "associatedResources" || typeof t.value !== "string")
			return false;
		const re = new RegExp(
			`^${t.value
				.split("*")
				.map((p) => p.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
				.join(".*")}$`,
		);
		return rids.some((rid) => re.test(rid));
	}
	if (q.type === "or")
		return ((q.or as unknown[]) ?? []).some((c) => matches(c, w));
	if (q.type === "and")
		return ((q.and as unknown[]) ?? []).every((c) => matches(c, w));
	if (q.type === "not") return !matches(q.not, w);
	return true;
};

const visible = () => {
	const userId = currentUser().id;
	return [...workflows.values()].filter((s) => canView(s, userId));
};

const byNewest = (a: Stored, b: Stored) =>
	b.workflow.metadata.creationTime.localeCompare(
		a.workflow.metadata.creationTime,
	);

const ridsOf = (body: unknown): string[] => {
	const rids = Array.isArray(body)
		? body
		: (body as { rids?: unknown })?.rids;
	return Array.isArray(rids)
		? rids.filter((r): r is string => typeof r === "string")
		: [];
};

export const emailPreview = (unit: Record<string, unknown>) => {
	const esc = (v: unknown) =>
		String(v ?? "")
			.replaceAll("&", "&amp;")
			.replaceAll("<", "&lt;")
			.replaceAll(">", "&gt;")
			.replaceAll('"', "&quot;");
	const body = Array.isArray(unit?.body) ? (unit.body as Unit[]) : [];
	const parts = body.map((c) => {
		const v = c?.[c?.type] as Record<string, unknown> | undefined;
		if (c?.type === "paragraph") return `<p>${esc(v?.text)}</p>`;
		if (c?.type === "button") {
			const link = String(v?.link ?? "");
			if (!/^https?:\/\//i.test(link)) return `<p>${esc(v?.text)}</p>`;
			return `<p><a href="${esc(link)}" style="display:inline-block;padding:6px 12px;background:#2d72d2;color:#fff;text-decoration:none;border-radius:3px">${esc(v?.text)}</a></p>`;
		}
		if (c?.type === "tablePlaceholder")
			return "<p><em>[dataset preview table]</em></p>";
		if (c?.type === "image") return "<p><em>[image]</em></p>";
		return "";
	});
	return `<div><h3>${esc(unit?.subject)}</h3>${parts.join("")}</div>`;
};

const svc: Service = {
	name: "recipes",
	prefix: PREFIX,
	handle: async ({ path, method, body }) => {
		const rest = path.slice(PREFIX.length);
		const seg = rest.split("/").filter(Boolean).map(decodeURIComponent);
		const userId = currentUser().id;

		if (method === "GET" && rest === "/recipeCapabilities") {
			const persisted = (await kvGet<Record<string, Stored>>("recipes", "workflows")) ?? {};
			return json({ capabilities: [...new Set([...capabilities, ...Object.values(persisted).flatMap((s) => s.workflow.units.map((u) => u.type))])] });
		}

		if (method === "PUT" && rest === "/preview/email")
			return json({ content: emailPreview((await body()) ?? {}) });

		if (method === "POST" && rest === "/searchWorkflows") {
			const payload = (await body()) as {
				from?: number;
				size?: number;
				query?: unknown;
			};
			const from = Math.max(0, Number(payload?.from) || 0);
			const size = Math.max(0, Number(payload?.size ?? 1000) || 0);
			const all = visible()
				.filter((s) => matches(payload?.query, s.workflow))
				.sort(byNewest);
			return json({
				hits: all.slice(from, from + size).map(view),
				total: all.length,
			});
		}

		if (seg[0] !== "workflow" && seg[0] !== "worfklow") return undefined;

		if (method === "GET" && rest === "/workflow/allowedOrganizations") {
			const persisted = (await kvGet<Record<string, Stored>>("recipes", "workflows")) ?? {};
			return json({ enabled: false, allowedOrganizationRids: [...new Set([org.rid, ...Object.values(persisted).map((s) => s.workflow.metadata.organization).filter((rid): rid is string => Boolean(rid))])] });
		}

		if (method === "PUT" && rest === "/workflow/create") {
			const payload = (await body()) as Request;
			const bad = validate(payload);
			if (bad) return invalid(bad);
			await assertReadable(payload);
			const created = create(payload);
			await kvSet("recipes", "workflows", Object.fromEntries(workflows));
			return json(view(created));
		}

		if (method === "GET" && rest === "/workflow/me")
			return json(
				visible()
					.filter(
						(s) =>
							s.workflow.metadata.author === userId ||
							isSubscriber(s.workflow, userId),
					)
					.sort(byNewest)
					.map(view),
			);

		if (method === "POST" && rest === "/workflow/view/batch") {
			const rids = ridsOf(await body());
			return json(
				rids
					.map((rid) => workflows.get(rid))
					.filter((s): s is Stored => Boolean(s && canView(s, userId)))
					.map(view),
			);
		}

		if (
			method === "POST" &&
			(rest === "/workflow/batch/runHistory" ||
				rest === "/workflow/batch/changeHistory")
		) {
			const key = rest.endsWith("runHistory") ? "runs" : "changes";
			const rids = ridsOf(await body());
			await kvGet("recipes", "workflows");
			return json({
				historiesByRid: Object.fromEntries(
					rids
						.map((rid) => [rid, workflows.get(rid)] as const)
						.filter(([, s]) => s && canView(s, userId))
						.map(([rid, s]) => [rid, (s as Stored)[key]]),
				),
			});
		}

		const rid = seg[1];
		const s = rid ? workflows.get(rid) : undefined;
		if (!s || !canView(s, userId)) return notFound();
		const action = seg[2];

		if (seg.length === 2 && method === "GET") return json(view(s));

		if (seg.length === 2 && method === "DELETE") {
			if (!canEdit(s, userId)) return forbidden();
			workflows.delete(s.workflow.rid);
			save();
			return new Response(null, { status: 204 });
		}

		if (method === "GET" && (action === "mute" || action === "unmute")) {
			s.muted = s.muted.filter((id) => id !== userId);
			if (action === "mute") s.muted.push(userId);
			save();
			return new Response(null, { status: 204 });
		}

		if (method === "GET" && action === "execute") {
			if (!canEdit(s, userId) && !isSubscriber(s.workflow, userId))
				return forbidden();
			await execute(s);
			return new Response(null, { status: 204 });
		}

		if (
			method === "GET" &&
			(action === "history" || action === "runHistory")
		) {
			await kvGet("recipes", "workflows");
			return json(s.runs);
		}

		if (method === "GET" && action === "changeHistory") return json(s.changes);

		if (method === "GET" && action === "checkCanMigrateToAutomate") {
			await kvGet("recipes", "workflows");
			return json({ canMigrate: s.workflow.units.length > 0, reasons: s.workflow.units.length ? [] : ["NO_UNITS"] });
		}

		if (method === "POST" && action === "migrateToAutomation") {
			if (!canEdit(s, userId)) return forbidden();
			const input = ((await body()) ?? {}) as Record<string, unknown>;
			const url = new URL("http://localhost/flow/api/flows");
			const response = await flow.handle({ path: url.pathname, url, method: "POST", req: new globalThis.Request(url, { method: "POST" }), body: async () => ({ name: String(input.name ?? s.workflow.metadata.name), description: s.workflow.metadata.description, graph: { nodes: s.workflow.units.map((unit, index) => ({ id: `unit-${index}`, type: unit.type, config: unit[unit.type] ?? {} })), edges: [] } }) });
			if (!response || !response.ok) return invalid("MigrationToAutomateFailed");
			const migrated = await response.json() as { rid: string };
			change(s, "migratedToAutomation");
			await kvSet("recipes", "workflows", Object.fromEntries(workflows));
			return json({ automationRid: migrated.rid, workflowRid: migrated.rid });
		}

		if (!canEdit(s, userId)) return forbidden();

		if (method === "PUT" && action === "edit") {
			const payload = (await body()) as Request;
			const bad = validate(payload);
			if (bad) return invalid(bad);
			await assertReadable(payload);
			return json(view(edit(s, payload)));
		}

		if (
			method === "PUT" &&
			(action === "pause" ||
				action === "pauseWorkflow" ||
				action === "unpauseWorkflow")
		) {
			const paused =
				action === "pause"
					? ((value) => typeof value === "boolean" ? value : (value as { isPaused?: boolean } | null)?.isPaused !== false)(await body())
					: action === "pauseWorkflow";
			s.workflow.metadata.isPaused = paused;
			change(s, paused ? "paused" : "resumed");
			await kvSet("recipes", "workflows", Object.fromEntries(workflows));
			return new Response(null, { status: 204 });
		}

		if (method === "PUT" && action === "makePublic") {
			s.workflow.metadata.isPublic = true;
			change(s, "madePublic");
			save();
			return new Response(null, { status: 204 });
		}

		return undefined;
	},
};

export default svc;
