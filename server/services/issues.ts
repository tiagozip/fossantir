import { demoData, onDemoPurge } from "../lib/demo-data";
import { kvGet, kvWriter } from "../db";
import {
	assertAccess,
	authorize,
	governedRid,
	READ,
	readabilityFor,
	WRITE,
} from "../lib/access";
import { resolvePrincipal } from "../lib/authz";
import { currentUser } from "../lib/current-user";
import { me, now, org, resources } from "../lib/store";
import { json, type Service } from "../router";
import {
	actorId,
	mayEditComment,
	commentResponse,
	invalidArgument,
	listOf,
	notFound as commentNotFound,
	publish,
	referencesIn,
	saveList,
	type Comment,
} from "./comments";

const prefix = "/issues/api";

type IssueSeverity =
	| "LOW"
	| "MEDIUM"
	| "HIGH"
	| "CRITICAL"
	| "LOW_PRIORITY"
	| "MEDIUM_PRIORITY"
	| "HIGH_PRIORITY"
	| "BLOCKING";

type IssueStatus =
	| "OPEN"
	| "IN_PROGRESS"
	| "RESOLVED"
	| "CLOSED"
	| "SUPPORT_ACTION_REQUIRED"
	| "CUSTOMER_ACTION_REQUIRED"
	| "AWAITING_FIX"
	| "ON_ROADMAP"
	| "PENDING_CLOSURE"
	| "ACKNOWLEDGED"
	| "AWAITING_VERIFY"
	| "AWAITING_TRIAGE";

type IssueAssignee =
	| { type: "user"; user: string }
	| { type: "group"; group: string };

type IssueAttribution = {
	time: string;
	userId: string;
};

type IssueMetadata =
	| {
			type: "data";
			data: {
				buildId?: string | null;
				dataLocator: {
					branchId: string;
					datasetRid: string;
					endTransactionRid?: string | null;
					schemaVersionId?: string | null;
				};
				columnNames?: string[];
			};
	  }
	| {
			type: "resource";
			resource: {
				issueTargetRid: string;
			};
	  }
	| {
			type: "objectData";
			objectData: {
				objectRid: string;
			};
	  }
	| {
			type: "dataRequest";
			dataRequest: {
				reason?: string;
				fields?: { name: string; description: string }[];
			};
	  }
	| {
			type: "question";
			question: Record<string, unknown>;
	  };

type Issue = {
	rid: string;
	title: string;
	description: string;
	severity: IssueSeverity;
	status: IssueStatus;
	archived: boolean;
	assignees: IssueAssignee[];
	assigneeIds: string[];
	reporterId: string;
	attribution: IssueAttribution;
	lastUpdateAttribution: IssueAttribution;
	latestRecordId: number;
	metadata: IssueMetadata;
	context?: { checkRid?: string };
	associatedProducts: string[];
	filingReasons: string[];
	followerUserIds: string[];
	externalTicketId: string | null;
	priority: number | null;
	supportType: string | null;
	linkedResourceRid: string | null;
	tagRids: string[];
	cbacMarkings: string[];
	associatedOrganizationRids: string[];
	created: { time: string; user: string };
	updated: { time: string; user: string };
	dueDate: string | null;
};

type IssueRecord = {
	recordId: number;
	issueRid: string;
	type: string;
	user: string;
	time: string;
	attribution: IssueAttribution;
	data: Record<string, unknown>;
};

type IssueCommentVisibility = "ALL" | "PALANTIR_SUPPORT";

const t0 = "2026-11-01T09:00:00.000Z";
const flights = resources.find((x) => x.name === "flights")?.rid ?? null;
const airports = resources.find((x) => x.name === "airports")?.rid ?? null;

const metadataFor = (linkedResourceRid: string | null): IssueMetadata => {
	if (!linkedResourceRid) return { type: "question", question: {} };
	if (linkedResourceRid.includes(".dataset.")) {
		return {
			type: "data",
			data: {
				buildId: null,
				dataLocator: {
					branchId: "master",
					datasetRid: linkedResourceRid,
					endTransactionRid: null,
					schemaVersionId: null,
				},
				columnNames: [],
			},
		};
	}
	return {
		type: "resource",
		resource: { issueTargetRid: linkedResourceRid },
	};
};

const assigneesFromIds = (ids: string[]): IssueAssignee[] =>
	ids.map((id) => ({ type: "user", user: id }));

const idsFromAssignees = (assignees: IssueAssignee[]): string[] =>
	assignees.map((a) => (a.type === "group" ? a.group : a.user));

const make = (
	n: number,
	title: string,
	description: string,
	severity: Issue["severity"],
	linkedResourceRid: string | null,
): Issue => ({
	rid: `ri.issues.main.issue.seed-${n}`,
	title,
	description,
	severity,
	status: "OPEN",
	archived: false,
	assignees: [{ type: "user", user: me.id }],
	assigneeIds: [me.id],
	reporterId: me.id,
	attribution: { time: t0, userId: me.id },
	lastUpdateAttribution: { time: t0, userId: me.id },
	latestRecordId: 1,
	metadata: metadataFor(linkedResourceRid),
	associatedProducts: [],
	filingReasons: [],
	followerUserIds: [me.id],
	externalTicketId: null,
	priority: null,
	supportType: null,
	linkedResourceRid,
	tagRids: [],
	cbacMarkings: [],
	associatedOrganizationRids: [],
	created: { time: t0, user: me.id },
	updated: { time: t0, user: me.id },
	dueDate: null,
});

const defaultIssues = [
	make(
		1,
		"delay_min has null values",
		"some rows in flights have no delay_min",
		"MEDIUM_PRIORITY",
		flights,
	),
	make(
		2,
		"airports is missing coordinates",
		"lat and lon are empty for several airports",
		"LOW_PRIORITY",
		airports,
	),
];

const stored = (await kvGet<{
	issues: Record<string, Issue>;
	records: Record<string, IssueRecord[]>;
	counter: number;
}>("issues", "state")) ?? {
	issues: Object.fromEntries((demoData() ? defaultIssues : []).map((i) => [i.rid, i])),
	records: Object.fromEntries(
		(demoData() ? defaultIssues : []).map((i) => [
			i.rid,
			[
				{
					recordId: 1,
					issueRid: i.rid,
					type: "CREATED",
					user: me.id,
					time: t0,
					attribution: { time: t0, userId: me.id },
					data: { type: "created" },
				},
			],
		]),
	),
	counter: 0,
};

const normalizeIssue = (raw: Issue): Issue => {
	const assigneeIds = raw.assigneeIds?.length
		? raw.assigneeIds
		: raw.assignees?.length
			? idsFromAssignees(raw.assignees)
			: [me.id];
	const assignees = raw.assignees?.length
		? raw.assignees
		: assigneesFromIds(assigneeIds);
	const createdTime = raw.created?.time ?? raw.attribution?.time ?? t0;
	const createdUser =
		raw.created?.user ?? raw.attribution?.userId ?? raw.reporterId ?? me.id;
	const updatedTime =
		raw.updated?.time ?? raw.lastUpdateAttribution?.time ?? createdTime;
	const updatedUser =
		raw.updated?.user ?? raw.lastUpdateAttribution?.userId ?? createdUser;
	const linkedResourceRid =
		raw.linkedResourceRid ??
		(raw.metadata?.type === "data"
			? raw.metadata.data.dataLocator.datasetRid
			: raw.metadata?.type === "resource"
				? raw.metadata.resource.issueTargetRid
				: raw.metadata?.type === "objectData"
					? raw.metadata.objectData.objectRid
					: null);
	return {
		...raw,
		archived: raw.archived ?? false,
		assignees,
		assigneeIds,
		reporterId: raw.reporterId ?? createdUser,
		attribution: raw.attribution ?? { time: createdTime, userId: createdUser },
		lastUpdateAttribution: raw.lastUpdateAttribution ?? {
			time: updatedTime,
			userId: updatedUser,
		},
		latestRecordId: raw.latestRecordId ?? 1,
		metadata: raw.metadata ?? metadataFor(linkedResourceRid),
		associatedProducts: raw.associatedProducts ?? [],
		filingReasons: raw.filingReasons ?? [],
		followerUserIds: raw.followerUserIds ?? [createdUser],
		externalTicketId: raw.externalTicketId ?? null,
		priority: raw.priority ?? null,
		supportType: raw.supportType ?? null,
		linkedResourceRid,
		tagRids: raw.tagRids ?? [],
		cbacMarkings: raw.cbacMarkings ?? [],
		associatedOrganizationRids: raw.associatedOrganizationRids ?? [],
		created: { time: createdTime, user: createdUser },
		updated: { time: updatedTime, user: updatedUser },
		dueDate: raw.dueDate ?? null,
	};
};

const issues = new Map<string, Issue>(
	Object.entries(stored.issues).map(([k, v]) => [k, normalizeIssue(v)]),
);
const records = new Map<string, IssueRecord[]>(
	Object.entries(stored.records).map(([k, list]) => [
		k,
		list.map((r) => ({
			...r,
			attribution: r.attribution ?? {
				time: r.time ?? t0,
				userId: r.user ?? me.id,
			},
		})),
	]),
);
let counter = stored.counter;

const save = kvWriter("issues", "state", () => ({
	issues: Object.fromEntries(issues),
	records: Object.fromEntries(records),
	counter,
}));

const record = (
	issueRid: string,
	type: string,
	data: Record<string, unknown> = {},
): IssueRecord => {
	const list = records.get(issueRid) ?? [];
	const time = now();
	const entry: IssueRecord = {
		recordId: list.length + 1,
		issueRid,
		type,
		user: me.id,
		time,
		attribution: { time, userId: me.id },
		data,
	};
	list.push(entry);
	records.set(issueRid, list);
	const issue = issues.get(issueRid);
	if (issue) issue.latestRecordId = entry.recordId;
	save();
	return entry;
};

const rids = (raw: unknown, key: string) => {
	if (Array.isArray(raw))
		return raw.filter((x): x is string => typeof x === "string");
	const inner = (raw as Record<string, unknown> | undefined)?.[key];
	return Array.isArray(inner)
		? inner.filter((x): x is string => typeof x === "string")
		: [];
};

type IssuePatch = Partial<Issue> & {
	addAssignees?: IssueAssignee[];
	removeAssignees?: IssueAssignee[];
	associatedOrganizations?: string[];
};

const apply = (issue: Issue, patch: IssuePatch): IssueRecord[] => {
	const time = now();
	const added: IssueRecord[] = [];
	const beforeStatus = issue.status;
	const beforeSeverity = issue.severity;
	const beforeTitle = issue.title;
	const beforeArchived = issue.archived;
	const beforeDueDate = issue.dueDate;
	const beforeAssignees = issue.assignees;

	const {
		addAssignees,
		removeAssignees,
		associatedOrganizations,
		...restPatch
	} = patch;

	Object.assign(issue, restPatch, {
		rid: issue.rid,
		reporterId: issue.reporterId,
		attribution: issue.attribution,
		created: issue.created,
		latestRecordId: issue.latestRecordId,
		updated: { time, user: me.id },
		lastUpdateAttribution: { time, userId: me.id },
	});

	if (associatedOrganizations) {
		issue.associatedOrganizationRids = associatedOrganizations;
	}

	if (addAssignees || removeAssignees) {
		const removeKeys = new Set(
			(removeAssignees ?? []).map(
				(a) => `${a.type}:${a.type === "group" ? a.group : a.user}`,
			),
		);
		const current = beforeAssignees.filter(
			(a) =>
				!removeKeys.has(`${a.type}:${a.type === "group" ? a.group : a.user}`),
		);
		const existingKeys = new Set(
			current.map((a) => `${a.type}:${a.type === "group" ? a.group : a.user}`),
		);
		for (const a of addAssignees ?? []) {
			const key = `${a.type}:${a.type === "group" ? a.group : a.user}`;
			if (!existingKeys.has(key)) {
				current.push(a);
				existingKeys.add(key);
			}
		}
		issue.assignees = current;
		issue.assigneeIds = idsFromAssignees(current);
		added.push(
			record(issue.rid, "ASSIGNEES_CHANGED", {
				type: "assigneesChanged",
				assigneesChanged: {
					addedAssignees: addAssignees ?? [],
					removedAssignees: removeAssignees ?? [],
				},
			}),
		);
	} else if (restPatch.assigneeIds && !restPatch.assignees) {
		issue.assignees = assigneesFromIds(restPatch.assigneeIds);
	} else if (restPatch.assignees && !restPatch.assigneeIds) {
		issue.assigneeIds = idsFromAssignees(restPatch.assignees);
	}

	if (restPatch.status && restPatch.status !== beforeStatus) {
		added.push(
			record(issue.rid, "STATUS_CHANGED", {
				type: "statusChanged",
				from: beforeStatus,
				to: restPatch.status,
				statusChanged: {
					previousStatus: beforeStatus,
					newStatus: restPatch.status,
				},
			}),
		);
	}
	if (restPatch.severity && restPatch.severity !== beforeSeverity) {
		added.push(
			record(issue.rid, "SEVERITY_CHANGED", {
				type: "severityChanged",
				severityChanged: {
					previousSeverity: beforeSeverity,
					newSeverity: restPatch.severity,
				},
			}),
		);
	}
	if (restPatch.title && restPatch.title !== beforeTitle) {
		added.push(
			record(issue.rid, "TITLE_CHANGED", {
				type: "titleChanged",
				titleChanged: {
					previousTitle: beforeTitle,
					newTitle: restPatch.title,
				},
			}),
		);
	}
	if (
		typeof restPatch.archived === "boolean" &&
		restPatch.archived !== beforeArchived
	) {
		added.push(
			record(issue.rid, "ARCHIVED_CHANGED", {
				type: "archivedChanged",
				archivedChanged: { archived: restPatch.archived },
			}),
		);
	}
	if (restPatch.dueDate !== undefined && restPatch.dueDate !== beforeDueDate) {
		added.push(
			record(issue.rid, "DUE_DATE_CHANGED", {
				type: "dueDateChanged",
				dueDateChanged: {
					previousDueDate: beforeDueDate,
					newDueDate: restPatch.dueDate,
				},
			}),
		);
	}
	if (added.length === 0) {
		added.push(record(issue.rid, "UPDATED", { type: "updated" }));
	}
	return added;
};

export const openIssue = (
	req: Partial<Issue> & {
		assigneeIds?: string[];
		assignees?: IssueAssignee[];
		associatedOrganizations?: string[];
	},
) => {
	counter += 1;
	const linkedResourceRid =
		req.linkedResourceRid ??
		(req.metadata?.type === "data"
			? req.metadata.data.dataLocator.datasetRid
			: req.metadata?.type === "resource"
				? req.metadata.resource.issueTargetRid
				: req.metadata?.type === "objectData"
					? req.metadata.objectData.objectRid
					: null);
	const issue = make(
		1000 + counter,
		req.title ?? "untitled issue",
		req.description ?? "",
		req.severity ?? "MEDIUM_PRIORITY",
		linkedResourceRid,
	);
	const time = now();
	issue.rid = `ri.issues.main.issue.${crypto.randomUUID()}`;
	if (req.assignees?.length) {
		issue.assignees = req.assignees;
		issue.assigneeIds = idsFromAssignees(req.assignees);
	} else {
		issue.assigneeIds = req.assigneeIds?.length ? req.assigneeIds : [me.id];
		issue.assignees = assigneesFromIds(issue.assigneeIds);
	}
	if (req.metadata) issue.metadata = req.metadata;
	if (req.context) issue.context = req.context;
	issue.associatedProducts = req.associatedProducts ?? [];
	issue.filingReasons = req.filingReasons ?? [];
	issue.followerUserIds = req.followerUserIds ?? [me.id];
	issue.externalTicketId = req.externalTicketId ?? null;
	issue.priority = req.priority ?? null;
	issue.supportType = req.supportType ?? null;
	issue.dueDate = req.dueDate ?? null;
	issue.tagRids = req.tagRids ?? [];
	issue.cbacMarkings = req.cbacMarkings ?? [];
	issue.associatedOrganizationRids =
		req.associatedOrganizationRids ?? req.associatedOrganizations ?? [];
	issue.created = { time, user: me.id };
	issue.updated = issue.created;
	issue.attribution = { time, userId: me.id };
	issue.lastUpdateAttribution = { time, userId: me.id };
	issues.set(issue.rid, issue);
	record(issue.rid, "CREATED", { type: "created" });
	return issue;
};

export type {
	Issue,
	IssueAssignee,
	IssueAttribution,
	IssueMetadata,
	IssueRecord,
	IssueSeverity,
	IssueStatus,
};

export const findIssue = (rid: string) => issues.get(rid);

export const recordsOf = (rid: string) => records.get(rid) ?? [];

const isOpenStatus = (status: Issue["status"]) =>
	status !== "CLOSED" && status !== "RESOLVED";

export const openIssuesLinkedTo = (resourceRid: string) =>
	[...issues.values()]
		.filter(
			(i) =>
				!i.archived &&
				isOpenStatus(i.status) &&
				i.linkedResourceRid === resourceRid,
		)
		.sort((a, b) => b.created.time.localeCompare(a.created.time));

const participates = (issue: Issue, userId: string, groups: Set<string>) =>
	issue.reporterId === userId ||
	issue.created.user === userId ||
	issue.followerUserIds.includes(userId) ||
	issue.assignees.some((assignee) =>
		assignee.type === "group"
			? groups.has(assignee.group)
			: assignee.user === userId,
	) ||
	issue.assigneeIds.includes(userId);

export const issueReader = async () => {
	const user = currentUser();
	if (user.isAdmin) return () => true;
	const principal = await resolvePrincipal(user.id);
	const readable = await readabilityFor(user);
	return (issue: Issue) => {
		if (principal.disabled) return false;
		if (participates(issue, user.id, principal.groups)) return true;
		const linked = issue.linkedResourceRid;
		return Boolean(linked && governedRid(linked) && readable(linked));
	};
};

export const issueWritable = async (issue: Issue) => {
	const user = currentUser();
	if (user.isAdmin) return true;
	const principal = await resolvePrincipal(user.id);
	if (principal.disabled) return false;
	if (participates(issue, user.id, principal.groups)) return true;
	const linked = issue.linkedResourceRid;
	if (!linked || !governedRid(linked)) return false;
	return (await authorize(linked, WRITE, user)).allowed;
};

export const setIssueStatus = (rid: string, status: Issue["status"]) => {
	const issue = issues.get(rid);
	if (issue) apply(issue, { status });
};

type IssueTag = {
	rid: string;
	name: string;
	color: string;
	category: string;
	supporter: IssueAssignee | null;
	scopeId: { organizationRid: string; type: "organizationRid" } | null;
};

const storedTags =
	(await kvGet<{ tags: Record<string, IssueTag>; counter: number }>(
		"issue-tags",
		"state",
	)) ?? { tags: {}, counter: 0 };
const tags = new Map<string, IssueTag>(
	Object.entries(storedTags.tags).map(([rid, tag]) => [rid, { ...tag, supporter: tag.supporter || null }]),
);
let tagCounter = storedTags.counter;
const saveTags = kvWriter("issue-tags", "state", () => ({
	tags: Object.fromEntries(tags),
	counter: tagCounter,
}));

const commentsOf = listOf;

const notFound = (rid: string) =>
	json(
		{
			errorCode: "NOT_FOUND",
			errorName: "Default:NotFound",
			errorInstanceId: crypto.randomUUID(),
			parameters: { issueRid: rid },
		},
		{ status: 404 },
	);

const targetRidsOf = (filter: unknown): string[] => {
	const targetRid = (
		filter as { targetRid?: { targetRids?: unknown } } | undefined
	)?.targetRid;
	return Array.isArray(targetRid?.targetRids)
		? targetRid.targetRids.filter(
				(rid): rid is string => typeof rid === "string",
			)
		: [];
};

type IssueSearchRequest = {
	filters?: unknown;
	aggregations?: Record<string, { filters?: unknown }>;
	from?: unknown;
	count?: unknown;
	requests?: unknown;
	sort?: { direction?: "ASC" | "DESC"; field?: string };
};

const severityRank: Record<string, number> = {
	LOW: 1,
	LOW_PRIORITY: 1,
	MEDIUM: 2,
	MEDIUM_PRIORITY: 2,
	HIGH: 3,
	HIGH_PRIORITY: 3,
	CRITICAL: 4,
	BLOCKING: 4,
};

const sortField: Record<string, (issue: Issue) => string | number> = {
	CREATED_AT: (issue) => issue.created.time,
	UPDATED_AT: (issue) => issue.updated.time,
	DUE_AT: (issue) => issue.dueDate ?? "",
	SEVERITY: (issue) => severityRank[issue.severity] ?? 0,
};

type IssueFilter = {
	type?: unknown;
	archived?: unknown;
	status?: { type?: unknown; include?: unknown; exclude?: unknown };
	label?: { labels?: unknown };
	text?: { queries?: unknown };
};

const matchesIssueFilter = (issue: Issue, filters: unknown[]) =>
	filters.every((filter) => {
		const typed = filter as IssueFilter;
		if (typed.type === "targetRid") {
			const targetRids = targetRidsOf(filter);
			return (
				!targetRids.length || targetRids.includes(issue.linkedResourceRid ?? "")
			);
		}
		if (typed.type === "status") {
			const status = typed.status;
			if (status?.type === "include" && Array.isArray(status.include))
				return status.include.includes(issue.status);
			if (status?.type === "exclude" && Array.isArray(status.exclude))
				return !status.exclude.includes(issue.status);
		}
		if (typed.type === "archived") {
			if (typed.archived === "ARCHIVED") return Boolean(issue.archived);
			if (typed.archived === "NOT_ARCHIVED") return !issue.archived;
		}
		if (typed.type === "label") {
			const labels = typed.label?.labels;
			return (
				!Array.isArray(labels) ||
				labels.every((rid) => issue.tagRids.includes(rid))
			);
		}
		if (typed.type === "text") {
			const queries = typed.text?.queries;
			if (Array.isArray(queries) && queries.length > 0) {
				const haystack =
					`${issue.rid} ${issue.title} ${issue.description} ${issue.linkedResourceRid ?? ""}`.toLowerCase();
				return queries.every(
					(q) => typeof q === "string" && haystack.includes(q.toLowerCase()),
				);
			}
		}
		return true;
	});

const issueSearchView = (issue: Issue) => {
	const linked = issue.linkedResourceRid;
	const metadata = linked
		? linked.startsWith("ri.foundry.main.dataset.")
			? {
					type: "data",
					data: { dataLocator: { datasetRid: linked, branchId: "master" } },
				}
			: {
					type: "resource",
					resource: { issueTargetRid: linked },
				}
		: { type: "question", question: {} };
	return {
		...issue,
		issueRid: issue.rid,
		attribution: { userId: issue.reporterId, time: issue.created.time },
		assignees: issue.assigneeIds.map((user) => ({ type: "user", user })),
		metadata,
	};
};

const searchIssues = (
	request: IssueSearchRequest,
	readable: (issue: Issue) => boolean,
) => {
	const filters = Array.isArray(request.filters) ? request.filters : [];
	const matches = [...issues.values()].filter(
		(issue) => readable(issue) && matchesIssueFilter(issue, filters),
	);
	const field = request.sort?.field ? sortField[request.sort.field] : undefined;
	const direction = request.sort?.direction === "ASC" ? 1 : -1;
	if (field)
		matches.sort((a, b) => {
			const left = field(a);
			const right = field(b);
			return left < right ? -direction : left > right ? direction : 0;
		});
	const aggregations = Object.fromEntries(
		Object.entries(request.aggregations ?? {}).map(([key, aggregation]) => {
			const aggregationFilters = Array.isArray(aggregation.filters)
				? aggregation.filters
				: [];
			const value = matches.filter((issue) =>
				matchesIssueFilter(issue, aggregationFilters),
			).length;
			return [key, { value }];
		}),
	);
	const from = Math.max(0, Number(request.from ?? 0));
	const count =
		request.count === undefined
			? matches.length
			: Math.max(0, Number(request.count));
	const page = matches.slice(from, from + count);
	return {
		nextPageToken: null,
		items: page.map((issue) => issueSearchView(issue)),
		hits: page.map((issue) => ({
			value: issueSearchView(issue),
		})),
		issues: page.map((issue) => issue.rid),
		results: page.map((issue) => ({
			issueRid: issue.rid,
			issue,
		})),
		total: matches.length,
		totalHits: matches.length,
		hitCount: matches.length,
		aggregations,
	};
};

const linkedRidsOf = (input: Record<string, unknown>) => {
	const found = new Set<string>();
	const walk = (value: unknown, depth = 0) => {
		if (depth > 6) return;
		if (typeof value === "string") {
			if (value.startsWith("ri.")) found.add(value);
			return;
		}
		if (Array.isArray(value)) for (const item of value) walk(item, depth + 1);
		else if (value && typeof value === "object")
			for (const item of Object.values(value)) walk(item, depth + 1);
	};
	walk(input.linkedResourceRid);
	walk(input.metadata);
	walk(input.context);
	return [...found].filter((rid) => governedRid(rid));
};

const requireReadOnLinks = async (input: Record<string, unknown>) => {
	for (const rid of linkedRidsOf(input)) await assertAccess(rid, READ);
};

const forbidden = () =>
	json(
		{
			errorCode: "PERMISSION_DENIED",
			errorName: "Default:PermissionDenied",
			errorInstanceId: crypto.randomUUID(),
			parameters: {},
		},
		{ status: 403 },
	);

const visibleIssue = async (rid: string) => {
	const issue = issues.get(rid);
	if (!issue) return undefined;
	return (await issueReader())(issue) ? issue : undefined;
};

const mutableIssue = async (rid: string) => {
	const issue = issues.get(rid);
	if (!issue) return undefined;
	return (await issueWritable(issue)) ? issue : undefined;
};

const commentsReadable = async (rid: string) =>
	!issues.has(rid) || Boolean(await visibleIssue(rid));

const svc: Service = {
	name: "issues",
	prefix,
	handle: async ({ path, method, body, url, req: httpReq }) => {
		const rest = path.slice(prefix.length);

		if (
			method === "POST" &&
			(rest === "/search/issues/v2/search" ||
				rest === "/search/issues/v2/search-v2")
		) {
			return json(
				searchIssues(
					((await body()) ?? {}) as IssueSearchRequest,
					await issueReader(),
				),
			);
		}

		if (method === "GET" && rest === "/tags") {
			const all = [...tags.values()];
			const start = Number(url.searchParams.get("start") ?? 0);
			const pageSize = Math.min(
				Math.max(Number(url.searchParams.get("pageSize") ?? 300), 1),
				1000,
			);
			const page = all.slice(start, start + pageSize);
			return json({
				values: page,
				nextPageToken:
					start + pageSize < all.length ? `${start + pageSize}` : null,
			});
		}

		if (
			(rest === "/tags" && method === "POST") ||
			(/^\/tags\/[^/]+$/.test(rest) &&
				(method === "PUT" || method === "DELETE"))
		)
			if (!currentUser().isAdmin) return forbidden();

		if (method === "POST" && rest === "/tags") {
			const req = ((await body()) ?? {}) as {
				category?: string;
				color?: string;
				name?: string;
				supporter?: IssueAssignee | null;
				scopeId?: string | IssueTag["scopeId"];
			};
			tagCounter += 1;
			const tag: IssueTag = {
				rid: `ri.issues.main.tag.${crypto.randomUUID()}`,
				name: req.name ?? "",
				color: req.color ?? "#000000",
				category: req.category ?? "",
				supporter: req.supporter || null,
				scopeId: typeof req.scopeId === "string"
					? { organizationRid: req.scopeId, type: "organizationRid" }
					: (req.scopeId ?? null),
			};
			tags.set(tag.rid, tag);
			saveTags();
			return json({ tag });
		}

		if ((method === "PUT" || method === "DELETE") && /^\/tags\/[^/]+$/.test(rest)) {
			const tagRid = decodeURIComponent(rest.slice("/tags/".length));
			const tag = tags.get(tagRid);
			if (!tag)
				return json(
					{
						errorCode: "NOT_FOUND",
						errorName: "Default:NotFound",
						errorInstanceId: crypto.randomUUID(),
						parameters: { tagRid },
					},
					{ status: 404 },
				);
			if (method === "DELETE") {
				tags.delete(tagRid);
				saveTags();
				return json({});
			}
			const req = ((await body()) ?? {}) as Partial<{
				category: string;
				color: string;
				name: string;
				supporter: IssueAssignee | null;
			}>;
			tag.name = req.name ?? tag.name;
			tag.color = req.color ?? tag.color;
			tag.category = req.category ?? tag.category;
			tag.supporter = req.supporter || null;
			saveTags();
			return json({ tag });
		}

		if (method === "GET" && /^\/issues\/[^/]+\/tags\/records$/.test(rest)) {
			const issueRid = decodeURIComponent(
				rest.slice("/issues/".length, -"/tags/records".length),
			);
			if (issues.has(issueRid) && !(await visibleIssue(issueRid)))
				return notFound(issueRid);
			const tagRecords = (records.get(issueRid) ?? [])
				.filter((r) => r.type === "TAGS_CHANGED")
				.map((r) => ({ ...r, data: { type: "associated", associated: r.data.tagsChanged } }));
			return json({ records: tagRecords, resolvedReferences: [] });
		}

		if (method === "GET" && rest === "/batch/resource/tags") {
			const resourceRids = url.searchParams.getAll("resourceRid");
			const readable = await issueReader();
			return json({
				associatedTags: resourceRids.map((rid) => ({
					issueRid: rid,
					tags: (() => {
						const found = issues.get(rid);
						return found && readable(found) ? found.tagRids : [];
					})().flatMap((tagRid) => {
						const tag = tags.get(tagRid);
						return tag ? [tag] : [];
					}),
				})),
			});
		}

		if (method === "POST" && rest === "/batch/resource/tags") {
			const req = ((await body()) ?? {}) as {
				addTagRids?: string[];
				issueRids?: string[];
				removeTagRids?: string[];
			};
			for (const issueRid of req.issueRids ?? []) {
				const issue = await mutableIssue(issueRid);
				if (!issue) continue;
				const remove = new Set(req.removeTagRids ?? []);
				const current = issue.tagRids.filter((rid) => !remove.has(rid));
				for (const rid of req.addTagRids ?? [])
					if (!current.includes(rid)) current.push(rid);
				issue.tagRids = current;
				record(issueRid, "TAGS_CHANGED", {
					type: "tagsChanged",
					tagsChanged: {
						addedTags: req.addTagRids ?? [],
						removedTags: req.removeTagRids ?? [],
					},
				});
			}
			save();
			return json({});
		}

		if (method === "POST" && rest === "/settings/access") {
			const request = ((await body()) ?? {}) as {
				checkGlobalSettings?: boolean;
				scopeIds?: { type: string; organizationRid: string }[];
			};
			const allSettings = ["RULE", "SUPPORT_CONFIG", "TAG", "TEMPLATE"];
			const allowed = currentUser().isAdmin
				? Object.fromEntries(allSettings.map((setting) => [setting, allSettings]))
				: {};
			const knownOrganizations = new Set([
				org.rid,
				...resources.filter((resource) => resource.type === "organization").map((resource) => resource.rid),
				...[...issues.values()].flatMap((issue) => issue.associatedOrganizationRids),
			]);
			return json({
				allowedGlobalIssueSettings: request.checkGlobalSettings === false ? {} : allowed,
				scopeIdAndAllowedIssueSettingsSet: (request.scopeIds ?? []).map((scopeId) => ({
					scopeId,
					allowedIssueSettings: knownOrganizations.has(scopeId.organizationRid) ? allowed : {},
				})),
			});
		}

		if (
			method === "GET" &&
			/^\/comments\/issues\/[^/]+\/visibility$/.test(rest)
		) {
			const issueRid = decodeURIComponent(rest.split("/")[3]);
			const issue = await visibleIssue(issueRid);
			if (!issue) return notFound(issueRid);
			return json(issue.supportType ? ["ALL", "PALANTIR_SUPPORT"] : ["ALL"]);
		}

		if (method === "GET" && /^\/comments\/[^/]+\/comments$/.test(rest)) {
			const issueRid = decodeURIComponent(
				rest.slice("/comments/".length, -"/comments".length),
			);
			if (!(await commentsReadable(issueRid))) return notFound(issueRid);
			return json({
				comments: commentsOf(issueRid),
				resolvedReferences: referencesIn(
					commentsOf(issueRid).map((c) => c.content.text),
				),
			});
		}

		if (method === "POST" && rest === "/comments/comments/batch") {
			const req = ((await body()) ?? {}) as {
				requests?: { issueRid?: string }[];
			};
			const requests = Array.isArray(req?.requests) ? req.requests : [];
			const allowed = new Map<string, boolean>();
			for (const request of requests) {
				const key = request.issueRid ?? "";
				if (!allowed.has(key)) allowed.set(key, await commentsReadable(key));
			}
			return json({
				responses: requests.map((request) => {
					const list = allowed.get(request.issueRid ?? "")
						? commentsOf(request.issueRid ?? "")
						: [];
					return {
						request,
						response: {
							comments: list,
							resolvedReferences: referencesIn(list.map((c) => c.content.text)),
						},
					};
				}),
			});
		}

		if (
			method === "POST" &&
			(rest === "/comments/comments/page" ||
				rest === "/comments/comments/page-v2")
		) {
			const req = ((await body()) ?? {}) as {
				issueRid?: string;
				pageSize?: number;
				nextPageToken?: string | null;
				sortOrder?: "OLDEST_TO_NEWEST" | "NEWEST_TO_OLDEST";
			};
			if (!(await commentsReadable(req.issueRid ?? "")))
				return notFound(req.issueRid ?? "");
			const all = commentsOf(req.issueRid ?? "");
			const ordered =
				req.sortOrder === "NEWEST_TO_OLDEST" ? [...all].reverse() : all;
			const pageSize = Math.min(Math.max(req.pageSize ?? 15, 1), 100);
			const offset = Number.isInteger(Number(req.nextPageToken))
				? Math.max(Number(req.nextPageToken), 0)
				: 0;
			const end = offset + pageSize;
			const page = ordered.slice(offset, end);
			return json({
				comments: page,
				nextPageToken: end < ordered.length ? `${end}` : null,
				totalCommentCount: ordered.length,
				resolvedReferences: referencesIn(page.map((c) => c.content.text)),
			});
		}

		if (method === "POST" && rest === "/comments/comments/counts") {
			const req = ((await body()) ?? {}) as {
				resources?: { rid?: string }[];
			};
			const resourceList = Array.isArray(req?.resources) ? req.resources : [];
			const responses: Record<string, { totalCount: number }> = {};
			for (const { rid } of resourceList) {
				if (typeof rid !== "string") continue;
				responses[rid] = {
					totalCount: (await commentsReadable(rid)) ? commentsOf(rid).length : 0,
				};
			}
			return json({ responses });
		}

		if (
			method === "PUT" &&
			/^\/comments\/issues\/[^/]+\/comment$/.test(rest)
		) {
			const issueRid = decodeURIComponent(
				rest.slice("/comments/issues/".length, -"/comment".length),
			);
			if (!(await visibleIssue(issueRid))) return notFound(issueRid);
			const req = ((await body()) ?? {}) as {
				content?: { text?: string; references?: unknown[] };
				commentVisibility?: IssueCommentVisibility;
			};
			const text = req?.content?.text ?? "";
			if (typeof text !== "string" || !text.trim())
				return invalidArgument("comment text is required");
			const author = { userId: actorId(httpReq), time: now() };
			const comment: Comment = {
				id: crypto.randomUUID(),
				locator: null,
				content: {
					text,
					references: Array.isArray(req.content?.references)
						? req.content.references
						: [],
				},
				visibility: req.commentVisibility ?? "ALL",
				createdBy: author,
				lastModifiedBy: author,
				reactions: {},
			};
			await saveList(issueRid, [...commentsOf(issueRid), comment]);
			publish(issueRid, { type: "created", created: commentResponse(comment) });
			record(issueRid, "COMMENT", {
				type: "comment",
				message: comment.content.text,
				commentId: comment.id,
			});
			return json(commentResponse(comment));
		}

		if (
			method === "PUT" &&
			/^\/comments\/issues\/[^/]+\/comment\/[^/]+$/.test(rest)
		) {
			const inner = rest.slice("/comments/issues/".length);
			const [issueRidRaw, , commentIdRaw] = inner.split("/");
			const issueRid = decodeURIComponent(issueRidRaw ?? "");
			const commentId = decodeURIComponent(commentIdRaw ?? "");
			if (!(await visibleIssue(issueRid))) return notFound(issueRid);
			const comment = commentsOf(issueRid).find((c) => c.id === commentId);
			if (!comment) return commentNotFound(commentId);
			if (!mayEditComment(comment, actorId(httpReq)))
				return json(
					{
						errorCode: "PERMISSION_DENIED",
						errorName: "Default:PermissionDenied",
						errorInstanceId: crypto.randomUUID(),
						parameters: {},
					},
					{ status: 403 },
				);
			const req = ((await body()) ?? {}) as {
				content?: { text?: string; references?: unknown[] };
			};
			if (req.content?.text !== undefined) {
				comment.content = {
					text: req.content.text,
					references: Array.isArray(req.content.references)
						? req.content.references
						: comment.content.references,
				};
			}
			comment.lastModifiedBy = { userId: actorId(httpReq), time: now() };
			await saveList(issueRid, commentsOf(issueRid));
			publish(issueRid, { type: "updated", updated: commentResponse(comment) });
			return json(commentResponse(comment));
		}

		if (
			method === "POST" &&
			(rest === "/search/issues/v2/batch" ||
				rest === "/search/issues/v2/batch-v2")
		) {
			const input = ((await body()) ?? {}) as
				| IssueSearchRequest
				| IssueSearchRequest[];
			const requests = Array.isArray(input) ? input : (input.requests ?? []);
			const readable = await issueReader();
			const responses = requests
				.filter((request): request is IssueSearchRequest =>
					Boolean(request && typeof request === "object"),
				)
				.map((request) => searchIssues(request, readable));
			return json(Array.isArray(input) ? responses : { responses });
		}

		if (method === "POST" && rest === "/issues") {
			const req = ((await body()) ?? {}) as Partial<Issue> & {
				assigneeIds?: string[];
				assignees?: IssueAssignee[];
				associatedOrganizations?: string[];
			};
			await requireReadOnLinks(req as Record<string, unknown>);
			const created = openIssue(req);
			return json({ rid: created.rid, issue: created });
		}

		if (method === "POST" && rest === "/batch/issues") {
			const readable = await issueReader();
			const found = rids(await body(), "issueRids").flatMap((rid) => {
				const issue = issues.get(rid);
				return issue && readable(issue) ? [issue] : [];
			});
			return json({
				...Object.fromEntries(found.map((i) => [i.rid, i])),
				issues: found,
			});
		}

		if (method === "PUT" && rest === "/batch/issues") {
			const req = ((await body()) ?? {}) as {
				issueRids?: string[];
				update?: IssuePatch;
				updates?: Record<string, IssuePatch>;
				updateIssuesRequests?: { issueRid: string; updateIssueRequest: IssuePatch }[];
			};
			const requests = Array.isArray(req.updateIssuesRequests) ? req.updateIssuesRequests : [];
			for (const { updateIssueRequest } of requests)
				await requireReadOnLinks((updateIssueRequest ?? {}) as Record<string, unknown>);
			const updatedRecords: Record<string, IssueRecord[]> = {};
			await requireReadOnLinks((req.update ?? {}) as Record<string, unknown>);
			for (const patch of Object.values(req.updates ?? {}))
				await requireReadOnLinks((patch ?? {}) as Record<string, unknown>);
			for (const rid of req.issueRids ?? []) {
				const issue = await mutableIssue(rid);
				if (issue) updatedRecords[rid] = apply(issue, req.update ?? {});
			}
			for (const [rid, patch] of Object.entries(req.updates ?? {})) {
				const issue = await mutableIssue(rid);
				if (issue) updatedRecords[rid] = apply(issue, patch);
			}
			for (const { issueRid, updateIssueRequest } of requests) {
				const issue = await mutableIssue(issueRid);
				if (issue) updatedRecords[issueRid] = apply(issue, updateIssueRequest ?? {});
			}
			return json({
				updatedRecords,
				updatedIssueRecords: Object.entries(updatedRecords).map(([issueRid, added]) => ({
					issueRid,
					updatedIssueRecords: { records: added, resolvedReferences: [] },
				})),
			});
		}

		if (method === "DELETE" && rest === "/batch/issues") {
			for (const rid of rids(await body(), "issueRids")) {
				if (!(await mutableIssue(rid))) continue;
				issues.delete(rid);
				records.delete(rid);
			}
			save();
			return json({});
		}

		if (method === "POST" && rest === "/batch/resources/issues") {
			const readable = await issueReader();
			const open = [...issues.values()].filter(
				(i) => !i.archived && isOpenStatus(i.status) && readable(i),
			);
			return json(
				Object.fromEntries(
					rids(await body(), "resourceRids").map((rid) => [
						rid,
						open.filter((i) => i.linkedResourceRid === rid),
					]),
				),
			);
		}

		if (method === "POST" && rest === "/create-aip-feedback-report") {
			const input = await body();
			if (!input || typeof input !== "object" || Array.isArray(input))
				return invalidArgument("feedback report must be an object");
			const issue = openIssue({
				title: typeof input.title === "string" ? input.title : "AIP feedback report",
				description: typeof input.description === "string" ? input.description : JSON.stringify(input),
			});
			record(issue.rid, "AIP_FEEDBACK", { type: "aipFeedback", feedback: input });
			return json({ rid: issue.rid });
		}

		const single = rest.match(/^\/issues\/([^/]+)(\/full-summary|\/records)?$/);
		if (!single) return undefined;
		const rid = decodeURIComponent(single[1]);
		const issue =
			method === "GET" ? await visibleIssue(rid) : await mutableIssue(rid);

		if (method === "GET" && !single[2]) {
			if (!issue) return notFound(rid);
			return json(issue);
		}

		if (method === "GET" && single[2] === "/full-summary") {
			if (!issue) return notFound(rid);
			return json({
				issue,
				records: records.get(rid) ?? [],
				resolvedReferences: [],
				associatedOrganizations: issue.associatedOrganizationRids,
				cbacMarkings: issue.cbacMarkings,
				assignees: issue.assigneeIds.map((id) => (id === me.id ? me : { id })),
				linkedResource:
					resources.find((x) => x.rid === issue.linkedResourceRid) ?? null,
			});
		}

		if (method === "GET" && single[2] === "/records") {
			if (!issue) return notFound(rid);
			const start = Number(url.searchParams.get("startRecordId") ?? 0);
			return json({
				records: (records.get(rid) ?? []).filter((r) => r.recordId >= start),
				resolvedReferences: [],
			});
		}

		if (method === "PUT" && !single[2]) {
			if (!issue) return notFound(rid);
			const patch = ((await body()) ?? {}) as IssuePatch;
			await requireReadOnLinks(patch as Record<string, unknown>);
			const added = apply(issue, patch);
			return json({
				...issue,
				records: added,
				resolvedReferences: [],
			});
		}

		if (method === "DELETE" && !single[2]) {
			if (!issue) return notFound(rid);
			issues.delete(rid);
			records.delete(rid);
			save();
			return json({});
		}

		return undefined;
	},
};

export default svc;

onDemoPurge(() => {
	const seeded = ["ri.issues.main.issue.seed-1", "ri.issues.main.issue.seed-2"];
	const removed = seeded.map((rid) => issues.delete(rid)).some(Boolean);
	for (const rid of seeded) records.delete(rid);
	if (removed) return save();
});
