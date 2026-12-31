import { defaultProjectRid } from "../lib/demo-data";
import { kvGet, kvSet } from "../db";
import { assertAccess, authorize, readabilityFor, requireWrite, WRITE } from "../lib/access";
import { listGroups } from "../lib/accounts";
import { can } from "../lib/authz";
import { currentUser, fallbackUser } from "../lib/current-user";
import { nextRunTimes, validTimeZone, validateCron } from "../lib/cron";
import { nullPercentagesOf, rowCountOf } from "../lib/dataset-rows";
import {
	branches,
	byRid,
	childrenOf,
	me,
	onTransactionCommit,
	resources,
	scheduleFlush,
	schemaOf,
	txnsOf,
} from "../lib/store";
import { json, type Service } from "../router";
import { monitorEvents, monitors } from "./object-sentinel";
import { latestJobRid } from "./build2";
import { runs } from "./job-tracker";
import { openIssue, setIssueStatus } from "./issues";
import { pushNotification } from "./notifications";

type CheckStatus =
	| "PASSED"
	| "FAILED"
	| "WARNING"
	| "ERROR"
	| "NOT_COMPUTABLE"
	| "NOT_APPLICABLE";

type Severity = "CRITICAL" | "MODERATE";

type Validation = Record<string, unknown>;

type ValidationResult = {
	status: "PASSED" | "FAILED" | "NOT_COMPUTABLE";
	message: string;
	validation: Validation;
};

type Outcome = {
	status: CheckStatus;
	message: string;
	value: unknown;
	eventId: string | null;
};

type Evaluation = Outcome & {
	checkRid: string;
	checkReportRid: string;
	evaluatedAt: string | null;
};

type RuleCondition = {
	condition?: {
		comparator?: string;
		thresholds?: Record<string, { double?: unknown } | undefined>;
		unit?: { baseUnit?: string };
	};
};

type CheckGroupPermissionGrant = {
	checkGroupPermission: "VIEW" | "EDIT" | "MANAGE";
	allowedUsers: string[];
	allowedGroups: string[];
};

type CheckGroup = {
	rid: string;
	checkGroupName: string;
	description: string;
	checkGroupIntent?: string;
	checkRids: string[];
	notifyOnFailureOnly?: boolean;
	notificationSchedule?: {
		schedule: string | null;
		timeZone: string;
	};
	monitoringViewRid?: string | null;
	permissions?: CheckGroupPermissionGrant[];
	createdBy: string;
	createdAt: string;
};

type Check = {
	participants: {
		datasetRid: string;
		branchId: string;
		columnNames: string[];
	}[];
	subjects: unknown[];
	groups: string[];
	validations: unknown[];
	schedule?: unknown;
	notes?: string;
	checkIntent?: string;
	issueConfiguration?: unknown;
	autoResolutionConfiguration?: unknown;
	custom?: boolean;
	monitorRuleRid?: string;
	checkRid: string;
	checkName: string;
	displayName: string;
	datasetRid: string;
	branchId: string;
	createdAt: string | undefined;
};

const prefix = "/data-health/api";

const checkTypes = [
	{
		checkName: "codeCheckMonitor",
		displayName: "Expectations",
		description:
			"Checks that the branch has a registered schema the expectations can be evaluated against.",
	},
	{
		checkName: "freshness",
		displayName: "Freshness",
		description: "Checks that the branch has received a committed transaction.",
	},
];

type Snooze = {
	reason: string;
	snoozedUntil: string | null;
	unsnoozeOnCheckPass: boolean;
	time: string;
};

type MonitoringView = {
	rid: string;
	name: string;
	description: string;
	parentFolderRid: string;
	checks: string[];
	createdAt: string;
	defaultActions?: Record<string, unknown[]>;
	enableExternalNotificationsForLegacyHealthChecks?: boolean;
};

type CodeCheckResult = {
	runRid: string;
	registrationRid: string;
	jobRid: string;
	status: string;
	definitions: unknown[];
	results: unknown[];
	inputs: unknown[];
	outputs: unknown[];
	retentionedResult: unknown;
	createdAt: string;
};

type MonitorRule = {
	rid: string;
	monitoringViewRid: string;
	name: string;
	description: string;
	targetType: string;
	templateRid: string;
	templateVersion: number;
	scope: unknown;
	condition: unknown;
	monitorRuleSop: unknown;
	createdBy: string;
	createdAt: string;
	updatedBy?: string;
	updatedAt?: string;
};

const doubleThresholds = (defaults: Record<string, number>) => ({
	type: "fullyConfigurable",
	fullyConfigurable: {
		defaultThresholds: Object.fromEntries(
			Object.entries(defaults).map(([severity, double]) => [
				severity,
				{ type: "double", double },
			]),
		),
		thresholdValueRestrictions: {
			allowedValueInclusiveLowerBound: 0,
			allowedValueInclusiveUpperBound: 1000000000,
		},
	},
});

const monitorTemplates = [
	{
		templateRid: "ri.data-health.main.monitor-template.dataset-row-count",
		version: 1,
		name: "Row count",
		description: "Alert when the row count of a dataset is not as expected.",
		targetType: "DATASET",
		checkName: "rowCount",
		availableSpecifiers: ["BRANCH_ID"],
		condition: {
			type: "condition",
			condition: {
				thresholds: doubleThresholds({ HIGH: 1 }),
				comparator: "LESS_THAN",
				unit: {
					baseUnit: "NONE",
					allowedUnitsEnum: ["NONE"],
					defaultNonNullUnit: { baseUnit: "NONE", multiplier: 1 },
				},
			},
		},
	},
	{
		templateRid:
			"ri.data-health.main.monitor-template.dataset-null-percentage",
		version: 1,
		name: "Null percentage",
		description: "Alert when a column holds more nulls than the threshold.",
		targetType: "DATASET",
		checkName: "nullPercentage",
		availableSpecifiers: ["BRANCH_ID"],
		condition: {
			type: "condition",
			condition: {
				thresholds: doubleThresholds({ HIGH: 0.5 }),
				comparator: "GREATER_THAN",
				unit: {
					baseUnit: "PERCENTAGE",
					allowedUnitsEnum: ["PERCENTAGE"],
					defaultNonNullUnit: { baseUnit: "PERCENTAGE", multiplier: 1 },
				},
			},
		},
	},
	{
		templateRid:
			"ri.data-health.main.monitor-template.dataset-schema-change",
		version: 1,
		name: "Schema change",
		description: "Alert when the columns of a dataset change.",
		targetType: "DATASET",
		checkName: "schemaChange",
		availableSpecifiers: ["BRANCH_ID"],
		condition: {
			type: "condition",
			condition: {
				thresholds: {
					type: "notConfigurable",
					notConfigurable: { thresholds: {} },
				},
				unit: {
					baseUnit: "NONE",
					allowedUnitsEnum: ["NONE"],
					defaultNonNullUnit: { baseUnit: "NONE", multiplier: 1 },
				},
			},
		},
	},
];

type PrincipalSets = {
	users: string[];
	groups: string[];
};

const emptyPrincipals = (): PrincipalSets => ({ users: [], groups: [] });

const principalIds = (input: unknown): string[] =>
	Array.isArray(input) ? input.filter((id): id is string => typeof id === "string" && id.length > 0) : [];

const principalSets = (input: unknown): PrincipalSets => {
	if (Array.isArray(input)) return { users: principalIds(input), groups: [] };
	const sets = input as Partial<PrincipalSets> | null | undefined;
	return { users: principalIds(sets?.users), groups: principalIds(sets?.groups) };
};

const updatePrincipals = (current: PrincipalSets, changed: PrincipalSets, add: boolean): PrincipalSets => {
	const update = (ids: string[], delta: string[]) => add
		? [...new Set([...ids, ...delta])]
		: ids.filter((id) => !delta.includes(id));
	return { users: update(current.users, changed.users), groups: update(current.groups, changed.groups) };
};

const canManageTarget = async (rid: string) =>
	Boolean(byRid(rid)) && (await can(undefined, rid, "compass:edit"));

const checkNameOfTemplate = (templateRid: string) =>
	monitorTemplates.find((template) => template.templateRid === templateRid)
		?.checkName;

type State = {
	checks: Check[];
	deleted: string[];
	paused: string[];
	allPaused: boolean;
	subscriptions: Record<string, Record<string, string>>;
	groupSubscriptions: Record<string, PrincipalSets>;
	checkSubscribers: Record<string, Record<string, PrincipalSets>>;
	viewSubscriptions: Record<string, string[]>;
	snoozes: Record<string, Snooze>;
	snoozeHistory: Record<string, (Snooze & { action: "SNOOZE" | "UNSNOOZE"; userId?: string })[]>;
	views: MonitoringView[];
	rules: MonitorRule[];
	schemas: Record<string, string>;
	groups: CheckGroup[];
	history: Record<string, Evaluation[]>;
	incidents: Record<string, { issueRid: string; createdAt: string }>;
	codeCheckResults: CodeCheckResult[];
	enrollmentViews: string[];
};

const state: State = {
	checks: [],
	deleted: [],
	paused: [],
	allPaused: false,
	subscriptions: {},
	groupSubscriptions: {},
	checkSubscribers: {},
	viewSubscriptions: {},
	snoozes: {},
	snoozeHistory: {},
	views: [],
	rules: [],
	schemas: {},
	groups: [],
	history: {},
	incidents: {},
	codeCheckResults: [],
	enrollmentViews: [],
	...(await kvGet<Partial<State>>("data-health", "state")),
};

for (const [rid, owned] of Object.entries(state.subscriptions as Record<string, unknown>))
	if (typeof owned === "string") state.subscriptions[rid] = { [fallbackUser.id]: owned };

const subscriptionOf = (rid: string, from: Pick<State, "subscriptions"> = state): string | undefined => {
	const owned: unknown = from.subscriptions[rid];
	if (typeof owned === "string") return currentUser().id === fallbackUser.id ? owned : undefined;
	return (owned as Record<string, string> | undefined)?.[currentUser().id];
};

const setSubscription = (rid: string, userIds: string[], severity?: string) => {
	const owned = { ...state.subscriptions[rid] };
	for (const id of userIds) {
		if (severity) owned[id] = severity;
		else delete owned[id];
	}
	if (Object.keys(owned).length) state.subscriptions[rid] = owned;
	else delete state.subscriptions[rid];
};

const subscribersAt = (rid: string, severities: string[], from: State) => {
	const owned: unknown = from.subscriptions[rid];
	const entries = Object.entries(typeof owned === "string" ? { [fallbackUser.id]: owned } : ((owned ?? {}) as Record<string, string>));
	return entries.filter(([, severity]) => severities.includes(severity)).map(([id]) => id);
};

const viewSubscriptionEntry = (viewRid: string, entry: string) => {
	const [severity, userId = byRid(viewRid)?.createdBy ?? ""] = entry.split("/");
	return { severity, userId };
};

const viewSubscribers = (viewRid: string, severity: string) => [
	...new Set(
		(state.viewSubscriptions[viewRid] ?? [])
			.map((entry) => viewSubscriptionEntry(viewRid, entry))
			.filter((entry) => entry.userId && entry.severity === severity)
			.map((entry) => entry.userId),
	),
];

const updateCheckSubscribers = (rid: string, changed: PrincipalSets, severity?: string) => {
	const bySeverity = state.checkSubscribers[rid] ?? {};
	if (severity) {
		bySeverity[severity] = updatePrincipals(bySeverity[severity] ?? emptyPrincipals(), changed, true);
		setSubscription(rid, changed.users, severity);
	} else {
		for (const [level, current] of Object.entries(bySeverity)) {
			const next = updatePrincipals(current, changed, false);
			if (next.users.length || next.groups.length) bySeverity[level] = next;
			else delete bySeverity[level];
		}
		setSubscription(rid, changed.users);
	}
	if (Object.keys(bySeverity).length) state.checkSubscribers[rid] = bySeverity;
	else delete state.checkSubscribers[rid];
};

type SubscriptionRequest = Partial<PrincipalSets> & {
	checkRid?: string;
	checkRids?: string[];
	severity?: string;
	usersAndGroupsToSubscribe?: PrincipalSets;
	usersAndGroupsToUnsubscribe?: PrincipalSets;
};

const subscriptionRequest = (input: SubscriptionRequest, add: boolean) =>
	principalSets((add ? input.usersAndGroupsToSubscribe : input.usersAndGroupsToUnsubscribe) ?? input);

let pendingPersist = Promise.resolve();

const persist = () => {
	const write = pendingPersist.then(async () => {
		await kvSet("data-health", "state", state);
	});
	pendingPersist = write.catch((error) => {
		console.error("[data-health] state persistence failed", error);
	});
	return write;
};

const defaultValidation = (
	checkName: string,
	severity: Severity = "MODERATE",
): Validation =>
	checkName === "codeCheckMonitor"
		? {
				type: "codeCheckMonitorConfiguration",
				codeCheckMonitorConfiguration: { severity },
			}
		: { type: "transactionCommitted", transactionCommitted: { severity } };

const validationSeverity = (validation: unknown): Severity => {
	if (!validation || typeof validation !== "object") return "MODERATE";
	const record = validation as Record<string, unknown>;
	const variant =
		typeof record.type === "string" &&
		record[record.type] &&
		typeof record[record.type] === "object"
			? (record[record.type] as Record<string, unknown>)
			: record;
	return variant.severity === "CRITICAL" ? "CRITICAL" : "MODERATE";
};

const derivedChecks = (): Check[] =>
	branches.flatMap((b) =>
		checkTypes.map((t) => ({
			checkRid: `ri.data-health.main.check.${t.checkName}.${b.id}.${b.datasetRid}`,
			participants: [
				{ datasetRid: b.datasetRid, branchId: b.id, columnNames: [] },
			],
			subjects: [],
			groups: [],
			validations: [defaultValidation(t.checkName)],
			checkName: t.checkName,
			displayName: t.displayName,
			datasetRid: b.datasetRid,
			branchId: b.id,
			createdAt: byRid(b.datasetRid)?.createdAt,
		})),
	);

type ScopeBase = {
	type?: string;
	singleTargetScope?: { target?: { rid?: string } };
	projectScope?: { projectRid?: string };
	folderScope?: { folderRid?: string };
};

type ScopeNode = {
	type?: string;
	base?: ScopeBase;
	and?: { scopes?: ScopeNode[] };
	or?: { scopes?: ScopeNode[] };
};

const datasetsUnder = (rid: string, seen = new Set<string>()): string[] => {
	if (seen.has(rid)) return [];
	seen.add(rid);
	const resource = byRid(rid);
	if (!resource) return [];
	if (resource.type === "dataset") return [rid];
	return childrenOf(rid).flatMap((child) => datasetsUnder(child.rid, seen));
};

const datasetsOfScopeBase = (base: ScopeBase | undefined): string[] => {
	if (!base) return [];
	const target = base.singleTargetScope?.target?.rid;
	if (target) return datasetsUnder(target);
	const container =
		base.projectScope?.projectRid ?? base.folderScope?.folderRid;
	return container ? datasetsUnder(container) : [];
};

const datasetsOfScopeNode = (node: ScopeNode | undefined): string[] => {
	if (!node) return [];
	if (node.base) return datasetsOfScopeBase(node.base);
	if (node.or?.scopes)
		return [
			...new Set(node.or.scopes.flatMap((child) => datasetsOfScopeNode(child))),
		];
	if (node.and?.scopes) {
		const sets = node.and.scopes.map((child) => datasetsOfScopeNode(child));
		if (!sets.length) return [];
		return sets[0].filter((rid) => sets.every((set) => set.includes(rid)));
	}
	return [];
};

const scopeDatasetRids = (scope: unknown) => {
	const record = scope as
		| { include?: ScopeNode; exclude?: ScopeNode | null }
		| undefined;
	const included = datasetsOfScopeNode(record?.include);
	if (!record?.exclude) return included;
	const excluded = new Set(datasetsOfScopeNode(record.exclude));
	return included.filter((rid) => !excluded.has(rid));
};

const scopeBranch = (scope: unknown) =>
	(
		scope as
			| { scopeSpecifiers?: { key?: string; value?: string }[] }
			| undefined
	)?.scopeSpecifiers?.find((item) => item.key === "BRANCH_ID")?.value ??
	"master";

const ruleSeverity = (rule: MonitorRule): Severity => {
	const thresholds =
		(rule.condition as RuleCondition | undefined)?.condition?.thresholds ?? {};
	return "CRITICAL" in thresholds || "HIGH" in thresholds
		? "CRITICAL"
		: "MODERATE";
};

const ruleBoundsValidation = (rule: MonitorRule): Validation => {
	const { comparator, threshold } = thresholdOf(rule);
	const severity = ruleSeverity(rule);
	const bound =
		typeof threshold === "number" ? { type: "count", count: threshold } : null;
	const bounds =
		comparator === "LESS_THAN" || comparator === "LESS_THAN_EQUAL"
			? { lowerBound: bound, upperBound: null }
			: comparator === "GREATER_THAN" || comparator === "GREATER_THAN_EQUAL"
				? { lowerBound: null, upperBound: bound }
				: { lowerBound: bound, upperBound: bound };
	return { type: "bounds", bounds: { severity, bounds } };
};

const ridIncludesRuleTarget = (value: unknown, rid: string): boolean => {
	if (typeof value === "string") return value === rid;
	if (Array.isArray(value)) return value.some((item) => ridIncludesRuleTarget(item, rid));
	if (value && typeof value === "object")
		return Object.values(value).some((item) => ridIncludesRuleTarget(item, rid));
	return false;
};

const ensureRuleMonitor = (rule: MonitorRule) => {
	const existing = [...monitors.entries()].find(([, entry]) => {
		const latest = entry.versions[entry.versions.length - 1];
		return ridIncludesRuleTarget(latest.logic, rule.rid);
	});
	const rid = existing?.[0] ?? `ri.object-sentinel.main.monitor.${crypto.randomUUID()}`;
	const createdAt = rule.createdAt;
	const branchRid = `ri.object-sentinel.main.branch.${rid.split(".").at(-1)}`;
	const eventId = `ri.object-sentinel.main.monitor-event.${crypto.randomUUID()}`;
	monitors.set(rid, {
		versions: [
			{
				name: rule.name,
				logic: {
					type: "data-health-rule",
					monitorRuleRid: rule.rid,
					monitoringViewRid: rule.monitoringViewRid,
					targetType: rule.targetType,
					scope: rule.scope,
					condition: rule.condition,
				},
				metadata: {
					rid,
					version: 1,
					createdBy: rule.createdBy,
					createdAt,
					branchRid,
					monitoringViewRid: rule.monitoringViewRid,
				},
			},
		],
		published: 1,
		mutedBy: new Set(),
	});
	monitorEvents.set(rid, [
		{
			eventId,
			id: eventId,
			monitorRid: rid,
			monitorVersion: 1,
			status: "SUCCESS",
			createdAt,
			timestamp: createdAt,
			startedAt: createdAt,
			completedAt: createdAt,
			branchRid,
			triggerType: "seed",
			result: { type: "NO_EFFECTS", status: "NO_EFFECTS" },
			affectedObjects: [],
			effects: [],
			seenBy: [],
		},
	]);
	const existingResource = resources.find((resource) => resource.rid === rid);
	if (existingResource) {
		existingResource.name = rule.name;
		existingResource.parent = rule.monitoringViewRid;
		existingResource.updatedAt = createdAt;
		existingResource.description = rule.description;
	} else {
		resources.push({
			rid,
			name: rule.name,
			type: "monitor",
			parent: rule.monitoringViewRid,
			createdBy: rule.createdBy,
			createdAt,
			updatedAt: createdAt,
			description: rule.description,
		});
	}
};

const checksForRule = (rule: MonitorRule): Check[] => {
	const branchId = scopeBranch(rule.scope);
	const ruleId = rule.rid.split(".").at(-1);
	const validations = [ruleBoundsValidation(rule)];
	const checkName = checkNameOfTemplate(rule.templateRid) ?? "rowCount";
	const columns =
		checkName === "nullPercentage"
			? ((rule.scope as { scopeSpecifiers?: { key?: string; value?: string }[] })
					?.scopeSpecifiers ?? [])
					.filter((item) => item.key === "COLUMN_NAME")
					.map((item) => item.value ?? "")
					.filter(Boolean)
			: [];
	return scopeDatasetRids(rule.scope).map((datasetRid) => ({
		checkRid: `ri.data-health.main.check.${checkName}.${ruleId}.${datasetRid}.${branchId}`,
		participants: [{ datasetRid, branchId, columnNames: columns }],
		subjects: [],
		groups: [],
		validations,
		checkName,
		displayName: rule.name,
		datasetRid,
		branchId,
		createdAt: rule.createdAt,
		monitorRuleRid: rule.rid,
	}));
};

const monitorChecks = () => state.rules.flatMap(checksForRule);

const allChecks = (): Check[] =>
	[
		...derivedChecks().filter(
			(check) => !state.checks.some((item) => item.checkRid === check.checkRid),
		),
		...state.checks,
		...monitorChecks(),
	]
		.filter((check) => !state.deleted.includes(check.checkRid))
		.map((check) => ({
			...check,
			groups: [
				...new Set([
					...(check.groups ?? []),
					...state.groups
						.filter((group) => group.checkRids.includes(check.checkRid))
						.map((group) => group.rid),
				]),
			],
		}));

const pruneHistory = () => {
	const live = new Set(allChecks().map((check) => check.checkRid));
	for (const rid of Object.keys(state.history))
		if (!live.has(rid)) delete state.history[rid];
};

const lastCommit = (datasetRid: string, branchId: string) =>
	txnsOf(datasetRid)
		.filter((t) => t.branchId === branchId && t.status === "COMMITTED")
		.at(-1);

const notComputable = (
	message: string,
	eventId: string | null = null,
): Outcome => ({ status: "NOT_COMPUTABLE", message, value: null, eventId });

const eventIdOf = (check: Check) =>
	latestJobRid(check.datasetRid) ??
	lastCommit(check.datasetRid, check.branchId)?.rid ??
	null;

const ruleOf = (check: Check) =>
	state.rules.find((item) => item.rid === check.monitorRuleRid);

const builtInOutcome = (check: Check): Outcome => {
	const eventId = eventIdOf(check);
	if (check.checkName === "codeCheckMonitor") {
		const hasSchema = Boolean(schemaOf(check.datasetRid, check.branchId));
		return {
			status: hasSchema ? "PASSED" : "FAILED",
			message: hasSchema
				? "dataset has a registered schema"
				: "no schema is registered for this branch",
			value: { type: "boolean", boolean: hasSchema },
			eventId,
		};
	}
	const commit = lastCommit(check.datasetRid, check.branchId);
	return {
		status: commit ? "PASSED" : "FAILED",
		message: commit
			? `last committed transaction closed at ${commit.closedAt}`
			: "no committed transaction on this branch",
		value: { type: "boolean", boolean: Boolean(commit) },
		eventId,
	};
};

const comparators: Record<
	string,
	{ label: string; test: (value: number, threshold: number) => boolean }
> = {
	LESS_THAN: {
		label: "less than",
		test: (value, threshold) => value < threshold,
	},
	LESS_THAN_EQUAL_TO: {
		label: "less than or equal to",
		test: (value, threshold) => value <= threshold,
	},
	GREATER_THAN: {
		label: "greater than",
		test: (value, threshold) => value > threshold,
	},
	GREATER_THAN_EQUAL_TO: {
		label: "greater than or equal to",
		test: (value, threshold) => value >= threshold,
	},
	EQUAL: { label: "equal to", test: (value, threshold) => value === threshold },
};

const comparatorAliases: Record<string, string> = {
	LESS_THAN_EQUAL: "LESS_THAN_EQUAL_TO",
	GREATER_THAN_EQUAL: "GREATER_THAN_EQUAL_TO",
};

const comparatorOf = (comparator?: string) =>
	comparator ? comparators[comparatorAliases[comparator] ?? comparator] : undefined;

const round = (value: number) => Math.round(value * 100) / 100;

const thresholdOf = (rule?: MonitorRule) => {
	const condition = (rule?.condition as RuleCondition | undefined)?.condition;
	const found = Object.values(condition?.thresholds ?? {}).find(
		(item) => typeof item?.double === "number",
	)?.double;
	return {
		comparator: condition?.comparator,
		threshold: typeof found === "number" ? found : undefined,
		unit: condition?.unit?.baseUnit ?? "NONE",
	};
};

const unusable = (check: Check) => {
	const eventId = eventIdOf(check);
	const { comparator, threshold } = thresholdOf(ruleOf(check));
	const comparison = comparatorOf(comparator);
	if (!comparison || threshold === undefined)
		return {
			outcome: notComputable(
				"monitor rule has no supported comparator and threshold",
				eventId,
			),
		};
	if (!lastCommit(check.datasetRid, check.branchId))
		return {
			outcome: notComputable(
				`branch ${check.branchId} has no committed transaction`,
				eventId,
			),
		};
	return { comparison, threshold };
};

const rowCountOutcome = async (check: Check): Promise<Outcome> => {
	const unusableCheck = unusable(check);
	if (unusableCheck.outcome) return unusableCheck.outcome;
	const { comparison, threshold } = unusableCheck;
	const count = await rowCountOf(check.datasetRid, check.branchId);
	const breached = comparison.test(count, threshold);
	return {
		status: breached ? "FAILED" : "PASSED",
		message: `row count ${count} is ${breached ? "" : "not "}${comparison.label} ${threshold}`,
		value: { type: "double", double: count },
		eventId: eventIdOf(check),
	};
};

const nullPercentageOutcome = async (check: Check): Promise<Outcome> => {
	const unusableCheck = unusable(check);
	if (unusableCheck.outcome) return unusableCheck.outcome;
	const { comparison, threshold } = unusableCheck;
	const { unit } = thresholdOf(ruleOf(check));
	const limit = unit === "PERCENTAGE" ? threshold * 100 : threshold;
	const columns = check.participants[0]?.columnNames ?? [];
	const stats = await nullPercentagesOf(check.datasetRid, check.branchId, columns);
	if (!stats.columns.length)
		return notComputable(
			`branch ${check.branchId} has no columns to measure`,
			eventIdOf(check),
		);
	const worst = stats.columns.reduce((a, b) =>
		b.percentNull > a.percentNull ? b : a,
	);
	const percentNull = round(worst.percentNull);
	const breached = comparison.test(percentNull, limit);
	return {
		status: breached ? "FAILED" : "PASSED",
		message: `column ${worst.column} is ${percentNull}% null, which is ${breached ? "" : "not "}${comparison.label} ${limit}`,
		value: { type: "double", double: percentNull },
		eventId: eventIdOf(check),
	};
};

type SchemaFields = { name: string; type: string; nullable: boolean };

const parseFingerprint = (fingerprint: string): SchemaFields[] =>
	fingerprint
		? fingerprint.split(",").map((entry) => {
				const [name, type, nullable] = entry.split("|");
				return { name, type, nullable: nullable === "null" };
		})
		: [];

const fingerprintOf = (datasetRid: string, branchId: string) => {
	const schema = schemaOf(datasetRid, branchId);
	if (!schema) return null;
	return schema.fields
		.map(
			(field) =>
				`${field.name}|${field.type}|${field.nullable === false ? "required" : "null"}`,
		)
		.join(",");
};

const describeSchemaChange = (before: SchemaFields[], after: SchemaFields[]) => {
	const previous = new Map(before.map((field) => [field.name, field]));
	const current = new Map(after.map((field) => [field.name, field]));
	const added = after.filter((field) => !previous.has(field.name)).map((f) => f.name);
	const removed = before.filter((field) => !current.has(field.name)).map((f) => f.name);
	const changed = after
		.filter((field) => {
			const old = previous.get(field.name);
			return old && (old.type !== field.type || old.nullable !== field.nullable);
		})
		.map((field) => `${field.name} (${previous.get(field.name)?.type} to ${field.type})`);
	return [
		added.length ? `added ${added.join(", ")}` : "",
		removed.length ? `removed ${removed.join(", ")}` : "",
		changed.length ? `changed ${changed.join(", ")}` : "",
	]
		.filter(Boolean)
		.join("; ");
};

const schemaChangeOutcome = (check: Check): Outcome => {
	const eventId = eventIdOf(check);
	const fingerprint = fingerprintOf(check.datasetRid, check.branchId);
	if (fingerprint === null)
		return notComputable(
			`no schema is registered for branch ${check.branchId}`,
			eventId,
		);
	const baseline = state.schemas[check.checkRid];
	const current = parseFingerprint(fingerprint);
	const columns = `schema of ${current.length} column${current.length === 1 ? "" : "s"}`;
	if (!baseline) {
		state.schemas[check.checkRid] = fingerprint;
		void persist();
		return {
			status: "PASSED",
			message: `baseline ${columns} recorded`,
			value: { type: "boolean", boolean: true },
			eventId,
		};
	}
	if (baseline === fingerprint)
		return {
			status: "PASSED",
			message: `${columns} unchanged`,
			value: { type: "boolean", boolean: true },
			eventId,
		};
	state.schemas[check.checkRid] = fingerprint;
	void persist();
	return {
		status: "FAILED",
		message: `${columns} changed: ${describeSchemaChange(parseFingerprint(baseline), current)}`,
		value: { type: "boolean", boolean: false },
		eventId,
	};
};

const outcomeOf = async (check: Check): Promise<Outcome> => {
	if (check.checkName === "rowCount") return rowCountOutcome(check);
	if (check.checkName === "nullPercentage")
		return nullPercentageOutcome(check);
	if (check.checkName === "schemaChange") return schemaChangeOutcome(check);
	return builtInOutcome(check);
};

const historyLimit = 50;

const syncIncident = (check: Check, evaluation: Evaluation) => {
	const config = check.issueConfiguration as
		| { shouldCreateIssue?: boolean; shouldAutoResolveIssue?: boolean }
		| undefined;
	const incident = state.incidents[check.checkRid];
	if (
		evaluation.status === "FAILED" &&
		config?.shouldCreateIssue &&
		!incident
	) {
		const issue = openIssue({
			title: `${check.displayName} failed on ${check.datasetRid}`,
			description: evaluation.message,
			severity: "HIGH",
			linkedResourceRid: check.datasetRid,
		});
		state.incidents[check.checkRid] = {
			issueRid: issue.rid,
			createdAt: evaluation.evaluatedAt ?? new Date().toISOString(),
		};
	}
	if (
		evaluation.status === "PASSED" &&
		incident &&
		config?.shouldAutoResolveIssue
	) {
		setIssueStatus(incident.issueRid, "RESOLVED");
		delete state.incidents[check.checkRid];
	}
};

const checkHasSubscribers = (
	check: Check,
	severity: Severity | null,
	anySeverity = false,
) => {
	const owned = Object.values(state.subscriptions[check.checkRid] ?? {});
	if (owned.some((level) => anySeverity || level !== "CRITICAL" || severity === "CRITICAL"))
		return true;
	const bySev = state.checkSubscribers[check.checkRid];
	if (bySev) {
		for (const [sev, sets] of Object.entries(bySev)) {
			if (
				(anySeverity || sev !== "CRITICAL" || severity === "CRITICAL") &&
				(sets.users.length > 0 || sets.groups.length > 0)
			)
				return true;
		}
	}
	return false;
};

const deliverCheckNotifications = (
	check: Check,
	evaluation: Evaluation,
	previousStatus: CheckStatus | undefined,
) => {
	if (isPaused(check.checkRid) || snoozeDetails(check.checkRid)) return;
	const failedSeverity =
		failedSeveritiesOf(validationResultsFor(check, evaluation))[0] ?? null;
	if (checkHasSubscribers(check, failedSeverity)) {
		const statusType =
			evaluation.status === "FAILED"
				? "data-health:check-failed"
				: evaluation.status === "WARNING"
					? "data-health:check-warning"
					: evaluation.status === "ERROR"
						? "data-health:check-error"
						: evaluation.status === "PASSED"
							? "data-health:check-passed"
							: null;
		if (statusType) {
			pushNotification({
				type: statusType,
				time: evaluation.evaluatedAt ?? undefined,
				arguments: {
					check: { checkRid: check.checkRid },
					dataset: { rid: check.datasetRid },
				},
			});
		}
		if (previousStatus && previousStatus !== evaluation.status) {
			const changeType =
				evaluation.status === "FAILED"
					? "check-failed"
					: evaluation.status === "WARNING"
						? "check-warning"
						: evaluation.status === "ERROR"
							? "check-error"
							: "check-passed";
			pushNotification({
				type: "data-health:check-status-changed",
				time: evaluation.evaluatedAt ?? undefined,
				arguments: {
					check: { checkRid: check.checkRid },
					change: {
						type: changeType,
						displayName: evaluation.status.toLowerCase(),
					},
				},
			});
		}
	}
	for (const group of state.groups) {
		if (!group.checkRids.includes(check.checkRid)) continue;
		const subs = state.groupSubscriptions[group.rid];
		if (!subs || (!subs.users.length && !subs.groups.length)) continue;
		const groupType =
			evaluation.status === "FAILED"
				? "data-health:check-group-failed"
				: evaluation.status === "WARNING"
					? "data-health:check-group-warning"
					: evaluation.status === "ERROR"
						? "data-health:check-group-error"
						: evaluation.status === "PASSED"
							? "data-health:check-group-passed"
							: null;
		if (groupType) {
			pushNotification({
				type: groupType,
				time: evaluation.evaluatedAt ?? undefined,
				arguments: { checkGroupRid: group.rid },
			});
		}
	}
	if (check.monitorRuleRid) {
		const rule = state.rules.find((item) => item.rid === check.monitorRuleRid);
		const subscribers = rule ? viewSubscribers(rule.monitoringViewRid, firingSeverity(rule)) : [];
		const notifiable =
			evaluation.status === "FAILED" ||
			(previousStatus && previousStatus !== evaluation.status);
		for (const userId of rule && notifiable ? subscribers : []) {
			pushNotification({
				type: "data-health:monitor-status-changed",
				time: evaluation.evaluatedAt ?? undefined,
				safeArguments: {
					monitoringViewRid: rule?.monitoringViewRid,
					monitorRuleRid: rule?.rid,
					target: check.datasetRid,
					status: evaluation.status,
				},
			}, userId);
		}
	}
};

const evaluateChecks = async (checks: Check[], notify = true) => {
	const evaluations: Evaluation[] = [];
	for (const check of checks) {
		const previousStatus = state.history[check.checkRid]?.at(-1)?.status;
		let outcome: Outcome;
		try {
			outcome = await outcomeOf(check);
		} catch (error) {
			outcome = {
				status: "ERROR",
				message: error instanceof Error ? error.message : String(error),
				value: null,
				eventId: eventIdOf(check),
			};
		}
		const evaluation: Evaluation = {
			...outcome,
			checkRid: check.checkRid,
			checkReportRid: `ri.data-health.main.check-report.${crypto.randomUUID()}`,
			evaluatedAt: new Date().toISOString(),
		};
		state.history[check.checkRid] = [
			...(state.history[check.checkRid] ?? []),
			evaluation,
		].slice(-historyLimit);
		syncIncident(check, evaluation);
		if (notify) deliverCheckNotifications(check, evaluation, previousStatus);
		evaluations.push(evaluation);
	}
	await persist();
	return evaluations;
};

const latestEvaluations = (check: Check, limit = 1): Evaluation[] => {
	const history = state.history[check.checkRid] ?? [];
	if (history.length) return history.slice(-limit).reverse();
	const derived =
		check.checkName === "freshness" || check.checkName === "codeCheckMonitor";
	const pending = derived
		? builtInOutcome(check)
		: notComputable("check has not run yet", eventIdOf(check));
	return [
		{
			...pending,
			checkRid: check.checkRid,
			checkReportRid: `ri.data-health.main.check-report.${check.checkRid}`,
			evaluatedAt: null,
		},
	];
};

const checkValidations = (check: Check): Validation[] => {
	if (check.validations.length) return check.validations as Validation[];
	if (check.monitorRuleRid) {
		const rule = state.rules.find((item) => item.rid === check.monitorRuleRid);
		if (rule) return [ruleBoundsValidation(rule)];
	}
	return [defaultValidation(check.checkName)];
};

const validationResultsFor = (
	check: Check,
	evaluation: Evaluation,
): ValidationResult[] => {
	const status: ValidationResult["status"] =
		evaluation.status === "PASSED"
			? "PASSED"
			: evaluation.status === "FAILED"
				? "FAILED"
				: "NOT_COMPUTABLE";
	return checkValidations(check).map((validation) => ({
		status,
		message: evaluation.message,
		validation,
	}));
};

const failedSeveritiesOf = (validations: ValidationResult[]): Severity[] => {
	const failed = validations
		.filter((item) => item.status === "FAILED")
		.map((item) => validationSeverity(item.validation));
	return (["CRITICAL", "MODERATE"] as const).filter((severity) =>
		failed.includes(severity),
	);
};

const reportView = (check: Check, evaluation: Evaluation) => {
	const validations = validationResultsFor(check, evaluation);
	return {
		check: { ...check, validations: checkValidations(check) },
		checkReportRid: evaluation.checkReportRid,
		eventId: evaluation.eventId,
		creationTime: evaluation.evaluatedAt ?? check.createdAt,
		eventTime: evaluation.evaluatedAt ?? check.createdAt,
		result: {
			status: evaluation.status,
			value: evaluation.value,
			validations,
			message: evaluation.message,
		},
	};
};

const reportFor = (check: Check) =>
	reportView(check, latestEvaluations(check)[0]);

const visibleCodeResults = async () => {
	const readable = await readabilityFor();
	const datasets = new Map(runs().map((run) => [run.jobId, run.datasetRid]));
	return state.codeCheckResults.filter((result) => readable(datasets.get(result.jobRid) ?? result.jobRid));
};

const summaryOfResults = (results: CodeCheckResult[]) => {
	const failed = results.filter((result) => result.status === "FAILED").length;
	const passed = results.filter((result) => result.status === "PASSED").length;
	return { total: results.length, passed, failed, status: failed ? "FAILED" : passed ? "PASSED" : "UNKNOWN" };
};

const latestCodeResultByJob = (jobRids: string[], results: CodeCheckResult[]) =>
	Object.fromEntries(jobRids.map((jobRid) => [jobRid, [...results].reverse().find((result) => result.jobRid === jobRid)]).filter(([, result]) => result));

const codeResultFrom = (input: Record<string, unknown>, registrationRid: string, jobRid: string): CodeCheckResult => {
	const inferredStatus = Array.isArray(input.results) && input.results.some((item) => (item as { status?: string }).status === "FAILED") ? "FAILED" : "PASSED";
	return {
	runRid: String(input.runRid ?? input.codeCheckRunRid ?? `ri.data-health.main.code-check-run.${crypto.randomUUID()}`),
	registrationRid,
	jobRid,
	status: String(input.status ?? inferredStatus),
	definitions: Array.isArray(input.definitions) ? input.definitions : [],
	results: Array.isArray(input.results) ? input.results : [],
	inputs: Array.isArray(input.inputs) ? input.inputs : [],
	outputs: Array.isArray(input.outputs) ? input.outputs : [],
	retentionedResult: input.retentionedResult ?? null,
	createdAt: new Date().toISOString(),
	};
};

const aggregateReports = (checks: Check[], filter?: { statuses?: string[]; checkNames?: string[] }) => {
	const reports = checks.map(reportFor).filter((report) =>
		(!filter?.statuses?.length || filter.statuses.includes(report.result.status)) &&
		(!filter?.checkNames?.length || filter.checkNames.includes(report.check.checkName))
	);
	const counts: Record<string, number> = {};
	for (const report of reports) counts[report.result.status] = (counts[report.result.status] ?? 0) + 1;
	return { reports, counts, aggregateMonitoringReports: { emptyAggregationCount: reports.length ? 0 : 1, aggregations: Object.entries(counts).map(([key, value]) => ({ key, value, count: value })) } };
};

const monitoringViewResponse = (view: MonitoringView) => ({
	...view,
	monitoringViewRid: view.rid,
	checkGroupRids: state.groups.filter((group) => group.monitoringViewRid === view.rid).map((group) => group.rid),
	checkRids: view.checks,
});

const addView = (input: { name?: string; description?: string; parentFolderRid?: string }, checks: string[]) => {
	const view: MonitoringView = {
		rid: `ri.data-health.main.monitoring-view.${crypto.randomUUID()}`,
		name: input.name ?? "Untitled monitoring view",
		description: input.description ?? "",
		parentFolderRid: input.parentFolderRid ?? "",
		checks,
		createdAt: new Date().toISOString(),
	};
	state.views.push(view);
	resources.push({ rid: view.rid, name: view.name, type: "monitoring-view" as never, parent: byRid(view.parentFolderRid) ? view.parentFolderRid : defaultProjectRid(), createdBy: currentUser().id, createdAt: view.createdAt, updatedAt: view.createdAt, description: view.description });
	scheduleFlush();
	return view;
};

const checksForView = (viewRid: string) => {
	const view = state.views.find((item) => item.rid === viewRid);
	const direct = new Set(view?.checks ?? []);
	const groupRids = state.groups.filter((group) => group.monitoringViewRid === viewRid).flatMap((group) => group.checkRids);
	for (const rid of groupRids) direct.add(rid);
	const ruleRids = new Set(state.rules.filter((rule) => rule.monitoringViewRid === viewRid).map((rule) => rule.rid));
	return allChecks().filter((check) => direct.has(check.checkRid) || (check.monitorRuleRid && ruleRids.has(check.monitorRuleRid)));
};

const summary = () => {
	const reports = allChecks().map(reportFor);
	const byStatus: Record<string, number> = {};
	for (const report of reports)
		byStatus[report.result.status] = (byStatus[report.result.status] ?? 0) + 1;
	return {
		healthy: !byStatus.FAILED && !byStatus.ERROR,
		datasetCount: resources.filter((r) => r.type === "dataset").length,
		checkCount: reports.length,
		monitorCount: state.rules.length,
		byStatus,
		checks: reports.map((report) => ({
			checkRid: report.check.checkRid,
			checkName: report.check.checkName,
			datasetRid: report.check.datasetRid,
			branchId: report.check.branchId,
			status: report.result.status,
			lastEvaluatedAt: report.eventTime,
			message: report.result.message,
		})),
	};
};

const isPaused = (rid: string) => state.allPaused || state.paused.includes(rid);

const snoozeDetails = (rid: string) => {
	const snooze = state.snoozes[rid];
	if (!snooze) return null;
	if (snooze.snoozedUntil && Date.parse(snooze.snoozedUntil) < Date.now()) {
		delete state.snoozes[rid];
		persist();
		return null;
	}
	return snooze;
};

const snoozedBy = (history: State["snoozeHistory"] | undefined, rid: string) =>
	history?.[rid]?.findLast((entry) => entry.action === "SNOOZE")?.userId ?? me.id;

const gqlSnooze = (rid: string) => {
	const snooze = snoozeDetails(rid);
	if (!snooze) return null;
	const userId = snoozedBy(state.snoozeHistory, rid);
	return {
		__typename: "HealthCheckSnoozeDetails",
		_id: `${rid}:snooze`,
		reason: snooze.reason,
		snoozedUntil: snooze.snoozedUntil,
		snoozeAttribution: {
			__typename: "HealthCheckSnoozeAttribution",
			time: snooze.time,
			user: { __typename: "User", id: userId, _id: userId },
		},
	};
};

const restMonitorRuleView = (rule: MonitorRule) => {
	const template = monitorTemplates.find(
		(item) => item.templateRid === rule.templateRid,
	);
	const scopeRecord =
		rule.scope && typeof rule.scope === "object"
			? (rule.scope as Record<string, unknown>)
			: {};
	const attribution = {
		userId: rule.createdBy || me.id,
		lastUpdated: rule.createdAt,
	};
	return {
		...rule,
		monitorRuleRid: rule.rid,
		monitorName: rule.name,
		monitorDescription: rule.description,
		monitorTemplateName: template?.name ?? rule.name,
		monitorTemplateDescription: template?.description ?? rule.description,
		scope: {
			...scopeRecord,
			scopeSpecifiers: Array.isArray(scopeRecord.scopeSpecifiers)
				? scopeRecord.scopeSpecifiers
				: [],
		},
		creationAttribution: attribution,
		updateAttribution: { userId: rule.updatedBy ?? attribution.userId, lastUpdated: rule.updatedAt ?? attribution.lastUpdated },
	};
};

export const monitorRuleView = (
	viewRid: string,
	ruleRid: string,
	metadata?: (rid: string) => unknown,
) => {
	const rule = state.rules.find(
		(item) => item.rid === ruleRid && item.monitoringViewRid === viewRid,
	);
	if (!rule) return null;
	const template = monitorTemplates.find(
		(item) => item.templateRid === rule.templateRid,
	);
	const checks = checksForRule(rule);
	const latestEvaluationsForRule = checks
		.map((check) => ({
			check,
			evaluation: latestEvaluations(check, 1)[0],
		}))
		.filter((item) => Boolean(item.evaluation));
	const firing = latestEvaluationsForRule.find(
		(item) =>
			item.evaluation.status === "FAILED" || item.evaluation.status === "ERROR",
	);
	const latestEval =
		firing?.evaluation ?? latestEvaluationsForRule[0]?.evaluation;
	const aggregatedStatus = latestEval
		? monitorStatus(rule, latestEval)
		: { __typename: "MonitorStatusV2_Passing" };
	const historyReports = checks
		.flatMap((check) =>
			(state.history[check.checkRid] ?? []).map((evaluation) => ({
				__typename: "MonitorReportV2",
				_id: evaluation.checkReportRid,
				status: monitorStatus(rule, evaluation),
				statusUpdatedAt: evaluation.evaluatedAt,
			})),
		)
		.sort((a, b) =>
			String(b.statusUpdatedAt).localeCompare(String(a.statusUpdatedAt)),
		)
		.slice(0, 10);
	const view = state.views.find((item) => item.rid === rule.monitoringViewRid);
	const viewMetadata = metadata
		? metadata(rule.monitoringViewRid)
		: {
				__typename: "ResourceMetadata",
				_id: `ResourceMetadata:${rule.monitoringViewRid}`,
				rid: rule.monitoringViewRid,
				openUrl: `/workspace/data-health/monitoring/${rule.monitoringViewRid}`,
			};
	return {
		__typename: "MonitorRule",
		_id: `${ruleRid}:rule`,
		rid: ruleRid,
		name: rule.name,
		description: rule.description,
		targetType: rule.targetType,
		aggregatedStatus,
		targetStatus: aggregatedStatus,
		targetStatusUpdatedAt: latestEval?.evaluatedAt ?? rule.createdAt,
		targetHistoryReports: { values: historyReports },
		snoozedConfigs: [],
		targetSnoozedConfigs: [],
		monitoringView: {
			__typename: "MonitoringView",
			_id: rule.monitoringViewRid,
			rid: rule.monitoringViewRid,
			description: view?.description ?? "",
			metadata: viewMetadata,
		},
		serviceDefinedSopResource: null,
		userDefinedSopResource: null,
		latestTemplate: template
			? {
					__typename: "MonitorTemplate",
					_id: `${template.templateRid}:${template.version}`,
					version: template.version,
					isDeprecated: false,
				}
			: null,
	};
};

export const monitoringViewGraphql = (
	viewRid: string,
	metadata?: (rid: string) => unknown,
) => {
	const rules = state.rules
		.filter((rule) => rule.monitoringViewRid === viewRid)
		.map((rule) => monitorRuleView(viewRid, rule.rid, metadata))
		.filter(
			(item): item is NonNullable<ReturnType<typeof monitorRuleView>> =>
				item !== null,
		);
	const view = state.views.find((item) => item.rid === viewRid);
	const checkRids = new Set(view?.checks ?? []);
	const viewChecks = allChecks().filter(
		(check) =>
			checkRids.has(check.checkRid) ||
			rules.some((rule) => rule.rid === check.monitorRuleRid),
	);
	const statusCounts = new Map<string, number>();
	const checkNameCounts = new Map<string, number>();
	for (const check of viewChecks) {
		const latest = latestEvaluations(check, 1)[0];
		const status = latest?.status ?? "NOT_COMPUTABLE";
		statusCounts.set(status, (statusCounts.get(status) ?? 0) + 1);
		checkNameCounts.set(
			check.checkName,
			(checkNameCounts.get(check.checkName) ?? 0) + 1,
		);
	}
	const passingRules = rules.filter(
		(rule) => rule.aggregatedStatus.__typename === "MonitorStatusV2_Passing",
	).length;
	const firingRules = rules.filter(
		(rule) => rule.aggregatedStatus.__typename === "MonitorStatusV2_Firing",
	).length;
	return {
		__typename: "MonitoringView",
		_id: viewRid,
		rid: viewRid,
		description: view?.description ?? "",
		rules,
		defaultActions: Object.entries(view?.defaultActions ?? {}).flatMap(([severity, actions]) => actions.map((action) => ({ severity, ...(action as object) }))),
		enableExternalNotificationsForLegacyHealthChecks: view?.enableExternalNotificationsForLegacyHealthChecks === true,
		rootCauseCategories: [],
		monitoringIncidents: [],
		hybridMonitoringOverview: {
			__typename: "HybridMonitoringOverview",
			reportCountByCheckResultStatus: [...statusCounts.entries()].map(
				([checkResultStatus, count]) => ({ checkResultStatus, count }),
			),
			reportCountByCheckResultStatusWithSeverity: [],
			reportCountByMonitorStatus: [
				{ monitorStatus: "PASSING", count: passingRules },
				{ monitorStatus: "FIRING_CRITICAL", count: firingRules },
			],
			reportCountByCheckName: [...checkNameCounts.entries()].map(
				([checkName, count]) => ({ checkName, count }),
			),
		},
		hybridMonitoringReportsV2: { values: [], nextPageToken: null },
		aggregateMonitoringReports: {
			emptyAggregationCount: 0,
			aggregations: [],
		},
		permissions: {
			__typename: "MonitoringViewPermissions",
			canManage: true,
			canManageDefaultActions: true,
		},
	};
};

export const healthChecksForSchedule = (
	scheduleRid: string,
	metadata: (rid: string) => unknown,
) =>
	allChecks()
		.filter(
			(check) =>
				(check.schedule as { scheduleRid?: string } | undefined)
					?.scheduleRid === scheduleRid,
		)
		.map((check) => healthCheck(check.checkRid, metadata));

const firingSeverity = (rule: MonitorRule) => {
	const condition = (rule.condition as RuleCondition | undefined)?.condition;
	return Object.keys(condition?.thresholds ?? {})[0] ?? "HIGH";
};

const monitorStatus = (rule: MonitorRule, evaluation: Evaluation) =>
	evaluation.status === "FAILED" || evaluation.status === "ERROR"
		? {
				__typename: "MonitorStatusV2_Firing",
				severity: firingSeverity(rule),
			}
		: { __typename: "MonitorStatusV2_Passing" };

export const monitorRulesForDatasets = (
	datasetRids: string[],
	branchName: string | null,
	metadata: (rid: string) => unknown,
) =>
	state.rules.flatMap((rule) => {
		const checks = checksForRule(rule).filter(
			(check) =>
				datasetRids.includes(check.datasetRid) &&
				(!branchName || check.branchId === branchName),
		);
		if (!checks.length) return [];
		const reports = checks
			.flatMap((check) =>
				(state.history[check.checkRid] ?? []).map((evaluation) => ({
					__typename: "MonitorReportV2",
					_id: evaluation.checkReportRid,
					status: monitorStatus(rule, evaluation),
					statusUpdatedAt: evaluation.evaluatedAt,
				})),
			)
			.sort((a, b) =>
				String(b.statusUpdatedAt).localeCompare(String(a.statusUpdatedAt)),
			)
			.slice(0, 10);
		const view = state.views.find(
			(item) => item.rid === rule.monitoringViewRid,
		);
		const latest = reports[0]?.status ?? {
			__typename: "MonitorStatusV2_Passing",
		};
		return [
			{
				__typename: "MonitorRule",
				_id: `${rule.rid}:schedule-rule`,
				rid: rule.rid,
				name: rule.name,
				description: rule.description,
				targetType: rule.targetType,
				aggregatedStatus: latest,
				targetStatus: latest,
				targetStatusUpdatedAt:
					reports[0]?.statusUpdatedAt ?? rule.createdAt,
				targetHistoryReports: { values: reports },
				snoozedConfigs: [],
				targetSnoozedConfigs: [],
				serviceDefinedSopResource: null,
				userDefinedSopResource: null,
				monitoringView: {
					__typename: "MonitoringView",
					_id: rule.monitoringViewRid,
					rid: rule.monitoringViewRid,
					metadata: metadata(rule.monitoringViewRid),
					rules: [
						{
							__typename: "MonitorRule",
							_id: `${rule.rid}:aggregate`,
							aggregatedStatus: latest,
						},
					],
					hybridMonitoringOverview: {
						__typename: "HybridMonitoringOverview",
						reportCountByCheckResultStatus: [],
					},
					defaultActions: [],
					description: view?.description ?? "",
				},
			},
		];
	});

export const healthCheck = (
	rid: string,
	metadata: (rid: string) => unknown,
) => {
	const check = allChecks().find((check) => check.checkRid === rid);
	if (!check) return null;
	const report = reportFor(check);
	const configuration = {
		__typename: "HealthCheckConfiguration",
		_id: `${rid}:configuration`,
		name: check.checkName,
		checkGroups: [],
		validations: [],
		notes: check.notes ?? "",
		schedule: check.schedule
			? { __typename: "HealthCheckSchedule", _id: `${rid}:schedule` }
			: null,
		subjectsV2: [
			{
				__typename: "HealthCheckSubject",
				columnNames: [],
				resource: {
					__typename: "CatalogDataset",
					rid: check.datasetRid,
					_id: check.datasetRid,
					metadata: metadata(check.datasetRid),
				},
				branch: {
					__typename: "BranchMetadata",
					name: check.branchId,
					_id: `${check.datasetRid}:${check.branchId}`,
				},
			},
		],
	};
	return {
		__typename: "HealthCheck",
		_id: rid,
		rid,
		configuration,
		info: {
			__typename: "HealthCheckInfo",
			_id: `${rid}:info`,
			displayName: check.displayName,
			checkDescription: report.result.message,
			eventType: check.checkName === "freshness" ? "TRANSACTION" : "SCHEMA",
		},
		reports: latestEvaluations(check, 10).map((evaluation) => {
			const item = reportView(check, evaluation);
			return {
				__typename: "HealthCheckReport",
				_id: item.checkReportRid,
				rid: item.checkReportRid,
				eventId: eventIdOf(check),
				eventTime: item.eventTime,
				createdAt: item.creationTime,
				lastModifiedAt: item.creationTime,
				result: {
					...item.result,
					value: null,
					highestFailedSeverity:
						failedSeveritiesOf(item.result.validations)[0] ?? null,
					lastFailedSeverity:
						failedSeveritiesOf(item.result.validations)[0] ?? "NONE",
				},
				healthCheck: { __typename: "HealthCheck", _id: rid, configuration },
			};
		}),
		isPaused: isPaused(rid),
		snoozeDetails: gqlSnooze(rid),
		subscriptionSeverity: subscriptionOf(rid) ?? null,
		permissions: { canManageCheck: true },
	};
};

export const updateHealthCheck = (
	args: Record<string, unknown>,
	metadata: (rid: string) => unknown,
) => {
	const rid = String(args.checkRid);
	if (typeof args.isPaused === "boolean") {
		state.paused = state.paused.filter((item) => item !== rid);
		if (args.isPaused) state.paused.push(rid);
	}
	if (typeof args.severity === "string")
		setSubscription(rid, [currentUser().id], args.severity);
	if (args.unsubscribe) updateCheckSubscribers(rid, { users: [currentUser().id], groups: [] });
	persist();
	return healthCheck(rid, metadata);
};

const snooze = (
	rids: string[],
	reason: string,
	snoozedUntil: string | null,
	unsnoozeOnCheckPass: boolean,
) => {
	const time = new Date().toISOString();
	for (const rid of rids) {
		state.snoozes[rid] = {
			reason,
			snoozedUntil,
			unsnoozeOnCheckPass,
			time,
		};
		state.snoozeHistory ??= {};
		state.snoozeHistory[rid] ??= [];
		state.snoozeHistory[rid].push({ ...state.snoozes[rid], action: "SNOOZE", userId: me.id });
		const check = allChecks().find((item) => item.checkRid === rid);
		if (check && checkHasSubscribers(check, null, true)) {
			pushNotification({
				type: "data-health:check-status-changed",
				time,
				arguments: {
					check: { checkRid: rid },
					change: { type: "check-snoozed", displayName: "snoozed" },
				},
			});
		}
	}
	return persist();
};

export const snoozeHealthChecks = async (
	args: Record<string, unknown>,
	metadata: (rid: string) => unknown,
) => {
	const rids = (args.checkRids as string[]) ?? [];
	await snooze(
		rids,
		String(args.snoozeReason ?? ""),
		typeof args.snoozeUntil === "string" ? args.snoozeUntil : null,
		args.unsnoozeOnCheckPass === true,
	);
	return rids.map((rid) => healthCheck(rid, metadata));
};

export const unsnoozeHealthChecks = async (
	args: Record<string, unknown>,
	metadata: (rid: string) => unknown,
) => {
	const rids = (args.checkRids as string[]) ?? [];
	for (const rid of rids) delete state.snoozes[rid];
	await persist();
	return rids.map((rid) => healthCheck(rid, metadata));
};

export const deleteHealthCheck = async (args: Record<string, unknown>) => {
	await removeCheck(String(args.checkRid));
	return true;
};

const removeCheck = (rid: string) => {
	state.checks = state.checks.filter((check) => check.checkRid !== rid);
	for (const group of state.groups)
		group.checkRids = group.checkRids.filter((item) => item !== rid);
	if (!state.deleted.includes(rid)) state.deleted.push(rid);
	delete state.snoozes[rid];
	delete state.subscriptions[rid];
	delete state.checkSubscribers[rid];
	state.paused = state.paused.filter((item) => item !== rid);
	for (const view of state.views)
		view.checks = view.checks.filter((item) => item !== rid);
	return persist();
};

const editableFields = [
	"validations",
	"schedule",
	"notes",
	"checkIntent",
	"issueConfiguration",
	"autoResolutionConfiguration",
	"groups",
];

const buildCheck = (
	input: Partial<Check> & { participant?: Check["participants"][number] },
	rid: string,
): Check => {
	const participant = input.participants?.[0] ?? input.participant;
	const datasetRid = participant?.datasetRid ?? "";
	const templateRid = String(input.checkTemplateRid ?? "");
	const checkName = String(
		input.checkName ??
			checkNameOfTemplate(templateRid) ??
			(templateRid.includes("nullPercentage")
				? "nullPercentage"
				: templateRid.includes("schemaChange")
					? "schemaChange"
					: templateRid.includes("rowCount")
						? "rowCount"
						: "freshness"),
	);
	const validations =
		Array.isArray(input.validations) && input.validations.length
			? input.validations
			: [defaultValidation(checkName)];
	return {
		checkRid: rid,
		checkName,
		displayName:
			input.displayName ??
			checkTypes.find((type) => type.checkName === checkName)?.displayName ??
			checkName,
		participants: input.participants ?? [],
		subjects: input.subjects ?? [],
		groups: input.groups ?? [],
		validations,
		schedule: input.schedule ?? undefined,
		notes: input.notes ?? "",
		checkIntent: input.checkIntent,
		issueConfiguration: input.issueConfiguration,
		autoResolutionConfiguration: input.autoResolutionConfiguration,
		custom: true,
		datasetRid,
		branchId: participant?.branchId ?? "master",
		createdAt: new Date().toISOString(),
	};
};

const notFound = (checkRid: string) =>
	json(
		{
			errorCode: "NOT_FOUND",
			errorName: "ChecksService:CheckNotFound",
			errorInstanceId: crypto.randomUUID(),
			parameters: { checkRid },
		},
		{ status: 404 },
	);

const groupView = (group: CheckGroup) => {
	const checks = allChecks().filter((check) =>
		group.checkRids.includes(check.checkRid),
	);
	const intent = group.checkGroupIntent ?? group.description ?? "";
	return {
		...group,
		checkGroupRid: group.rid,
		description: intent,
		checkGroupIntent: intent,
		notifyOnFailureOnly: group.notifyOnFailureOnly ?? false,
		notificationSchedule: group.notificationSchedule ?? {
			schedule: null,
			timeZone: "UTC",
		},
		monitoringViewRid: group.monitoringViewRid ?? null,
		checks,
		checkCount: checks.length,
	};
};

const groupPermission = async (rid: string) => {
	const group = state.groups.find((item) => item.rid === rid);
	if (!group) return "NONE";
	const user = currentUser();
	const groups = (await listGroups()).filter((item) => item.members.includes(user.id)).map((item) => item.id);
	if (user.isAdmin || group.createdBy === user.id) return "MANAGE";
	return ["MANAGE", "EDIT", "VIEW"].find((role) =>
		group.permissions?.some((grant) => grant.checkGroupPermission === role &&
			(grant.allowedUsers.includes(user.id) || grant.allowedGroups.some((id) => groups.includes(id))))) ?? "NONE";
};

const canViewGroup = async (group: CheckGroup) => !group.permissions || (await groupPermission(group.rid)) !== "NONE";

const visibleGroups = async () => {
	const visible = await Promise.all(state.groups.map(canViewGroup));
	return state.groups.filter((_, index) => visible[index]);
};

const visibleChecks = async () => {
	const readable = await readabilityFor();
	return allChecks().filter((check) =>
		[check.datasetRid, ...check.participants.map((participant) => participant.datasetRid)].every((rid) => !rid || readable(rid)),
	);
};

const requireCheckWrite = async (rids: unknown) => {
	const wanted = new Set((Array.isArray(rids) ? rids : [rids]).filter((rid): rid is string => typeof rid === "string"));
	for (const check of allChecks().filter((item) => wanted.has(item.checkRid)))
		await requireWrite(...new Set([check.datasetRid, ...check.participants.map((participant) => participant.datasetRid)].filter((rid) => rid && byRid(rid))));
};

const readableChecks = async (rids: string[]) => {
	const wanted = new Set(rids);
	const known = new Map(allChecks().filter((check) => wanted.has(check.checkRid)).map((check) => [check.checkRid, check]));
	const readable = new Set<string>();
	for (const rid of wanted) {
		const check = known.get(rid);
		const datasets = [check?.datasetRid, ...(check?.participants ?? []).map((participant) => participant.datasetRid)].filter((item): item is string => !!item && !!byRid(item));
		const decisions = await Promise.all([...new Set(datasets)].map((datasetRid) => authorize(datasetRid)));
		if (decisions.every(({ allowed }) => allowed)) readable.add(rid);
	}
	return readable;
};

const requireCheckSubscription = async (rid: string, changed: PrincipalSets) => {
	const check = allChecks().find((item) => item.checkRid === rid);
	if (!check) return;
	const datasets = [...new Set([check.datasetRid, ...check.participants.map((participant) => participant.datasetRid)].filter((item) => item && byRid(item)))];
	for (const datasetRid of datasets) await assertAccess(datasetRid);
	if (changed.groups.length || changed.users.some((id) => id !== currentUser().id)) await requireWrite(...datasets);
};

const adminOnly = () =>
	currentUser().isAdmin
		? undefined
		: json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied", errorInstanceId: crypto.randomUUID(), parameters: {} }, { status: 403 });

const permissionRank = { NONE: 0, VIEW: 1, EDIT: 2, MANAGE: 3 } as const;

const groupDenied = async (rid: string, needed: "EDIT" | "MANAGE") => {
	const held = (await groupPermission(rid)) as keyof typeof permissionRank;
	if (permissionRank[held] >= permissionRank[needed]) return undefined;
	return json(
		{
			errorCode: "PERMISSION_DENIED",
			errorName: "CheckGroupsService:PermissionDenied",
			errorInstanceId: crypto.randomUUID(),
			parameters: { checkGroupRid: rid },
		},
		{ status: 403 },
	);
};

const targetRidsOf = (input: unknown): string[] =>
	Array.isArray(input)
		? input.filter((rid): rid is string => typeof rid === "string")
		: typeof input === "string"
			? [input]
			: input && typeof input === "object"
				? Object.keys(input)
				: [];

const ridsOf = (input: unknown): string[] => {
	const record = input as
		| {
				checkRids?: unknown;
				checkGroupRids?: unknown;
				rids?: unknown;
				requests?: unknown;
				checks?: unknown;
		  }
		| undefined;
	const list = Array.isArray(input)
		? input
		: (record?.checkRids ??
				record?.checkGroupRids ??
				record?.rids ??
				record?.requests ??
				record?.checks);
	return Array.isArray(list)
		? list
				.map((item) =>
					typeof item === "string"
						? item
						: typeof (item as { checkRid?: unknown } | null)?.checkRid ===
								"string"
							? (item as { checkRid: string }).checkRid
							: null,
				)
				.filter((item): item is string => typeof item === "string")
		: [];
};

const syncCheckGroups = (checkRid: string, groupRids?: string[]) => {
	if (!Array.isArray(groupRids)) return;
	const target = new Set(groupRids);
	for (const group of state.groups) {
		if (target.has(group.rid)) {
			if (!group.checkRids.includes(checkRid)) group.checkRids.push(checkRid);
		} else {
			group.checkRids = group.checkRids.filter((id) => id !== checkRid);
		}
	}
};

const computeNextCronRuns = (schedule: string, count: number) => {
	const fields = schedule.trim().split(/\s+/);
	if (fields.length < 5 || fields.length > 7) return null;
	const [minField, hourField] = fields;
	const minute = /^\d+$/.test(minField)
		? Math.min(59, Math.max(0, Number(minField)))
		: 0;
	const hour = /^\d+$/.test(hourField)
		? Math.min(23, Math.max(0, Number(hourField)))
		: 9;
	const base = new Date();
	base.setUTCSeconds(0, 0);
	base.setUTCMinutes(minute);
	base.setUTCHours(hour);
	if (base.getTime() <= Date.now()) base.setUTCDate(base.getUTCDate() + 1);
	return Array.from({ length: count }, (_, idx) => {
		const next = new Date(base.getTime() + idx * 86_400_000);
		return next.toISOString();
	});
};

const pendingEvaluations = new Map<string, ReturnType<typeof setTimeout>>();

const evaluateAfterCommit = (datasetRid: string) => {
	clearTimeout(pendingEvaluations.get(datasetRid));
	pendingEvaluations.set(
		datasetRid,
		setTimeout(() => {
			pendingEvaluations.delete(datasetRid);
			evaluateChecks(
				allChecks().filter((check) => check.datasetRid === datasetRid),
			).catch((error) =>
				console.error("[data-health] commit evaluation failed", error),
			);
		}, 300),
	);
};

const flushPendingEvaluations = async () => {
	if (!pendingEvaluations.size) return;
	const datasetRids = [...pendingEvaluations.keys()];
	for (const timer of pendingEvaluations.values()) clearTimeout(timer);
	pendingEvaluations.clear();
	await evaluateChecks(
		allChecks().filter((check) => datasetRids.includes(check.datasetRid)),
	);
};

onTransactionCommit(evaluateAfterCommit);
void evaluateChecks(allChecks(), false).catch((error) =>
	console.error("[data-health] startup evaluation failed", error),
);

const svc: Service = {
	name: "data-health",
	prefix,
	handle: async ({ path, method, body, url }) => {
		await flushPendingEvaluations();
		const rest = path.slice(prefix.length);
		const readState = async () => {
			await pendingPersist;
			return (await kvGet<State>("data-health", "state")) ?? state;
		};

		if (method === "POST" && rest.startsWith("/monitoring/troubleshooting/")) {
			const checkGroup = rest.match(/^\/monitoring\/troubleshooting\/check-group\/([^/]+)\/reports$/);
			const viewReports = rest.match(/^\/monitoring\/troubleshooting\/view\/([^/]+)\/reports$/);
			const target = rest.match(/^\/monitoring\/troubleshooting\/statuses\/([^/]+)$/);
			const aggregated = rest.match(/^\/monitoring\/troubleshooting\/statuses\/aggregated\/([^/]+)$/);
			const history = rest === "/monitoring/troubleshooting/status/history" || rest === "/monitoring/troubleshooting/status/history-for-monitor";
			if (!checkGroup && !viewReports && !target && !aggregated && !history) return undefined;
			const input = await body();
			const group = checkGroup && state.groups.find((item) => item.rid === decodeURIComponent(checkGroup[1]));
			const viewRid = viewReports ? decodeURIComponent(viewReports[1]) : aggregated ? decodeURIComponent(aggregated[1]) : undefined;
			const view = viewRid && state.views.find((item) => item.rid === viewRid);
			if ((checkGroup && !group) || (viewRid && !view))
				return notFound(viewRid ?? decodeURIComponent(checkGroup?.[1] ?? ""));
			const targetRid = target ? decodeURIComponent(target[1]) : input?.targetRid;
			const monitorRid = input?.monitorRid ?? input?.monitorRuleRid;
			const checks = allChecks().filter((check) => {
				if (group && !group.checkRids.includes(check.checkRid)) return false;
				if (view && !view.checks.includes(check.checkRid) && !state.rules.some((rule) => rule.rid === check.monitorRuleRid && rule.monitoringViewRid === view.rid)) return false;
				if (targetRid && check.datasetRid !== targetRid) return false;
				if (monitorRid && check.monitorRuleRid !== monitorRid) return false;
				return true;
			});
			const reports = checks.flatMap((check) => latestEvaluations(check, history ? 50 : 1).map((evaluation) => {
				const rule = state.rules.find((item) => item.rid === check.monitorRuleRid);
				const failing = evaluation.status === "FAILED" || evaluation.status === "ERROR";
				return { ...reportView(check, evaluation), targetRid: check.datasetRid, monitorRid: check.monitorRuleRid ?? check.checkRid, status: failing ? { type: "firing", firing: { severity: rule ? firingSeverity(rule) : "HIGH" } } : { type: "passing", passing: {} } };
			}));
			const from = input?.startTime ?? input?.from;
			const to = input?.endTime ?? input?.to;
			const filtered = reports.filter((report) =>
				(!from || String(report.creationTime ?? "") >= String(from)) &&
				(!to || String(report.creationTime ?? "") <= String(to)),
			).sort((a, b) => String(b.creationTime ?? "").localeCompare(String(a.creationTime ?? "")));
			const offset = Math.max(0, Number(input?.pageToken) || 0);
			const size = Math.max(1, Math.min(1000, Number(input?.pageSize) || 100));
			const values = filtered.slice(offset, offset + size);
			return json({ reports: values, statusReports: values, total: filtered.length, statusCounts: { passing: filtered.filter((report) => report.status.type === "passing").length, firing: filtered.filter((report) => report.status.type === "firing").length }, nextPageToken: offset + size < filtered.length ? String(offset + size) : null });
		}

		if (method === "POST" && rest === "/cron/getNextRunTimes") {
			const input = ((await body()) ?? {}) as {
				schedule?: string;
				timeZone?: string;
			};
			const schedule = String(input.schedule ?? "");
			const timeZone = String(input.timeZone ?? "UTC");
			const count = Math.min(
				100,
				Math.max(
					1,
					Number(url.searchParams.get("numberOfRunTimes")) || 5,
				),
			);
			const error = !schedule
				? "Cron expression is empty"
				: !validTimeZone(timeZone)
					? "Unknown time zone"
					: validateCron(schedule);
			if (error)
				return json({ type: "failure", failure: { error } });
			const times = nextRunTimes(schedule, timeZone, count).map((date) =>
				date.toISOString(),
			);
			return json({
				type: "success",
				success: { nextRunTimes: times },
			});
		}
		if (method === "POST" && rest === "/code-checks/results/batch/jobs") {
			const input = (await body()) ?? {};
			const jobRids = Array.isArray(input) ? input : (input.jobRids ?? []);
			return json({ latestRunResultsByJob: latestCodeResultByJob(jobRids, await visibleCodeResults()) });
		}
		if (method === "POST" && rest === "/code-checks/results/batch/jobs/summaries") {
			const input = (await body()) ?? {};
			const jobRids = Array.isArray(input) ? input : (input.jobRids ?? []);
			const results = await visibleCodeResults();
			return json({ latestRunSummariesByJob: Object.fromEntries(jobRids.map((jobRid: string) => [jobRid, summaryOfResults(results.filter((result) => result.jobRid === jobRid))])) });
		}
		if (method === "POST" && rest === "/code-checks/results/batch/runs") {
			const input = (await body()) ?? {};
			const runRids = Array.isArray(input) ? input : (input.runRids ?? []);
			const results = await visibleCodeResults();
			return json({ resultsByRun: Object.fromEntries(runRids.map((runRid: string) => [runRid, results.find((result) => result.runRid === runRid)]).filter(([, result]) => result)) });
		}
		const publishCodeResultMatch = rest.match(/^\/code-checks\/results\/registrationRid\/([^/]+)\/jobRid\/([^/]+)$/);
		if (method === "POST" && publishCodeResultMatch) {
			const jobRid = decodeURIComponent(publishCodeResultMatch[2]);
			const run = runs().find((item) => item.jobId === jobRid);
			if (run) await assertAccess(run.datasetRid, WRITE);
			const input = ((await body()) ?? {}) as Record<string, unknown>;
			const result = codeResultFrom(input, decodeURIComponent(publishCodeResultMatch[1]), jobRid);
			const existing = state.codeCheckResults.findIndex((item) => item.runRid === result.runRid);
			if (existing >= 0) {
				const previous = state.codeCheckResults[existing];
				if (previous.jobRid !== result.jobRid || previous.registrationRid !== result.registrationRid)
					return json({ errorCode: "CONFLICT", errorName: "Default:Conflict" }, 409);
				state.codeCheckResults.splice(existing, 1);
			}
			state.codeCheckResults.push(result);
			await persist();
			return json(result);
		}
		const codeRunMatch = rest.match(/^\/code-checks\/results\/runRid\/([^/]+)$/);
		if (method === "GET" && codeRunMatch) {
			const runRid = decodeURIComponent(codeRunMatch[1]);
			const result = (await visibleCodeResults()).find((item) => item.runRid === runRid);
			return result ? json(result) : notFound(runRid);
		}
		if (method === "POST" && rest.startsWith("/checks/v2/reindex/")) {
			const rid = decodeURIComponent(rest.slice("/checks/v2/reindex/".length));
			const check = (await visibleChecks()).find((item) => item.checkRid === rid);
			if (!check) return notFound(rid);
			await evaluateChecks([check]);
			return json(null);
		}

		if (
			method === "POST" &&
			[
				"/overview/v3/rids",
				"/overview/v3/filter",
				"/overview/v3/filter/sorted",
			].includes(rest)
		) {
			const input = await body();
			const readable = await readabilityFor();
			const reports = allChecks()
				.filter(
					(check) => readable(check.checkRid) && readable(check.datasetRid),
				)
				.map(reportFor);
			if (rest === "/overview/v3/rids")
				return json(
					Object.fromEntries(
						reports
							.filter((r) => input.includes(r.check.checkRid))
							.map((r) => [r.check.checkRid, r]),
					),
				);
			const filter = input.filter ?? input;
			const isUnder = (rid: string, ancestors: string[]) => {
				for (let at = byRid(rid); at; at = at.parent ? byRid(at.parent) : undefined)
					if (ancestors.includes(at.rid)) return true;
				return false;
			};
			const rows = reports.filter((r) => {
				const c = r.check;
				return (
					(!filter.checkNames?.length ||
						filter.checkNames.includes(c.checkName)) &&
					(!filter.statuses?.length ||
						filter.statuses.includes(r.result.status)) &&
					(!filter.datasetRids?.length ||
						filter.datasetRids.includes(c.datasetRid)) &&
					(!filter.participantOrSubjectRids?.length ||
						filter.participantOrSubjectRids.includes(c.datasetRid)) &&
					(!filter.compassAncestorRids?.length ||
						isUnder(c.datasetRid, filter.compassAncestorRids)) &&
					(!filter.branchIds?.length || filter.branchIds.includes(c.branchId))
				);
			});
			const severityRank = (report: (typeof rows)[number]) => {
				if (report.result.status !== "FAILED") return 2;
				const severities = failedSeveritiesOf(report.result.validations);
				if (severities.includes("CRITICAL")) return 0;
				if (severities.includes("MODERATE")) return 1;
				return 2;
			};
			for (const sort of [...(input.sort ?? [])].reverse()) {
				if (
					sort.key !== "STATUS" &&
					sort.key !== "SEVERITY" &&
					sort.key !== "CHECK_RUN_TIME"
				)
					continue;
				rows.sort((a, b) => {
					const direction = sort.order === "DESC" ? -1 : 1;
					if (sort.key === "SEVERITY")
						return (severityRank(a) - severityRank(b)) * direction;
					const left =
						sort.key === "STATUS" ? a.result.status : (a.creationTime ?? "");
					const right =
						sort.key === "STATUS" ? b.result.status : (b.creationTime ?? "");
					return left.localeCompare(right) * direction;
				});
			}
			const offset = Math.max(
				0,
				Number(url.searchParams.get("pageToken")) || 0,
			);
			const limit = Math.min(
				1000,
				Math.max(1, Number(url.searchParams.get("pageSize")) || 100),
			);
			const page = rows.slice(offset, offset + limit);
			return json({
				reports:
					rest === "/overview/v3/filter"
						? Object.fromEntries(page.map((r) => [r.check.checkRid, r]))
						: page,
				pageToken: offset + limit < rows.length ? String(offset + limit) : null,
			});
		}
		if (rest === "/checks/reports/v2/events") {
			const input = await body();
			const eventIds = new Set<string>(
				Array.isArray(input) ? input : (input?.eventIds ?? []),
			);
			const checkRids = new Set<string>(
				Array.isArray(input) ? [] : (input?.checkRids ?? []),
			);
			const matched: { check: Check; evaluation: Evaluation }[] = [];
			for (const check of allChecks()) {
				if (checkRids.size && !checkRids.has(check.checkRid)) continue;
				let newest: Evaluation | undefined;
				for (const evaluation of state.history[check.checkRid] ?? []) {
					if (!evaluation.eventId || !eventIds.has(evaluation.eventId)) continue;
					if (
						!newest ||
						(newest.evaluatedAt ?? "") < (evaluation.evaluatedAt ?? "")
					)
						newest = evaluation;
				}
				if (newest) matched.push({ check, evaluation: newest });
			}
			const reports = matched.map((item) =>
				reportView(item.check, item.evaluation),
			);
			const checkReportByEventId: Record<string, (typeof reports)[number]> = {};
			for (const report of reports) {
				const eventId = report.eventId;
				if (!eventId) continue;
				const prev = checkReportByEventId[eventId];
				if (!prev || (prev.creationTime ?? "") < (report.creationTime ?? ""))
					checkReportByEventId[eventId] = report;
			}
			return json({
				reports,
				checkReportByEventId,
			});
		}
		if (rest === "/checks/reports/v2/latest") {
			const rids = await body();
			const limit = Math.min(
				100,
				Math.max(1, Number(url.searchParams.get("limit")) || 1),
			);
			return json(
				Object.fromEntries(
					allChecks()
						.filter((c) => rids.includes(c.checkRid))
						.map((c) => [
							c.checkRid,
							latestEvaluations(c, limit).map((e) => reportView(c, e)),
						]),
				),
			);
		}
		if (method === "GET" && rest.startsWith("/checks/reports/v2/")) {
			const reportRid = decodeURIComponent(
				rest.slice("/checks/reports/v2/".length),
			);
			const evaluation = Object.values(state.history)
				.flat()
				.find((item) => item.checkReportRid === reportRid);
			const check = evaluation
				? allChecks().find((c) => c.checkRid === evaluation.checkRid)
				: undefined;
			return check && evaluation
				? json(reportView(check, evaluation))
				: notFound(reportRid);
		}
		if (method === "POST" && rest === "/checks/issues") {
			const state = await readState();
			const rids = ridsOf(await body());
			return json(
				Object.fromEntries(
					rids
						.filter((rid) => state.incidents[rid])
						.map((rid) => [rid, state.incidents[rid].issueRid]),
				),
			);
		}
		if (method === "POST" && rest === "/checks/state/batch/incidents") {
			const state = await readState();
			const rids = ridsOf(await body());
			return json(
				Object.fromEntries(
					rids
						.filter((rid) => state.incidents[rid])
						.map((rid) => [rid, { checkRid: rid, ...state.incidents[rid] }]),
				),
			);
		}
		if (method === "POST" && rest === "/evaluate") {
			const input = (await body()) ?? {};
			const rids = Array.isArray(input.checkRids) ? input.checkRids : undefined;
			const evaluations = await evaluateChecks(
				allChecks().filter((c) => !rids || rids.includes(c.checkRid)),
			);
			return json(
				evaluations.map((e) => ({
					checkRid: e.checkRid,
					checkReportRid: e.checkReportRid,
					status: e.status,
					message: e.message,
					evaluatedAt: e.evaluatedAt,
				})),
			);
		}
		if (method === "POST" && rest === "/checks/state/snooze-details") {
			const stored = await readState();
			const rids = (await body()) as string[];
			return json(
				Object.fromEntries(
					rids
						.map((rid) => [rid, stored.snoozes[rid]] as const)
						.filter(([, details]) => !details?.snoozedUntil || Date.parse(details.snoozedUntil) >= Date.now())
						.filter(([, details]) => details)
						.map(([rid, details]) => [
							rid,
							{
								reason: details?.reason,
								snoozedUntil: details?.snoozedUntil,
								unsnoozeOnCheckPass: details?.unsnoozeOnCheckPass,
								snoozeAttribution: { userId: snoozedBy(stored.snoozeHistory, rid), time: details?.time },
							},
						]),
				),
			);
		}
		if (method === "POST" && rest === "/checks/state/snooze") {
			const input = await body();
			await requireCheckWrite(input?.checksToSnooze ?? []);
			await snooze(
				input.checksToSnooze ?? [],
				input.snoozeReason ?? input.reason ?? "",
				input.snoozeUntil ?? null,
				input.unsnoozeOnCheckPass === true,
			);
			return json(null);
		}
		if (method === "POST" && rest === "/checks/state/unsnooze") {
			const unsnoozed = await body();
			await requireCheckWrite(unsnoozed);
			for (const rid of Array.isArray(unsnoozed) ? (unsnoozed as string[]) : []) {
				const existing = state.snoozes[rid];
				if (existing) {
					state.snoozeHistory ??= {};
					state.snoozeHistory[rid] ??= [];
					state.snoozeHistory[rid].push({ ...existing, time: new Date().toISOString(), action: "UNSNOOZE", userId: me.id });
				}
				delete state.snoozes[rid];
			}
			await persist();
			return json(null);
		}
		if (method === "POST" && rest === "/checks/state/snooze-history") {
			const state = await readState();
			const input = (await body()) ?? {};
			const rids = ridsOf(input);
			const start = Date.parse(input.startExclusive ?? "") || 0;
			return json(Object.fromEntries(rids.map((rid) => [rid, (state.snoozeHistory?.[rid] ?? [])
				.filter((entry) => Date.parse(entry.time) > start)
				.map((entry) => entry.action === "SNOOZE" ? {
					type: "snoozeDetails",
					snoozeDetails: { reason: entry.reason, snoozedAt: entry.time, snoozedUntil: entry.snoozedUntil, snoozedBy: entry.userId ?? me.id },
				} : {
					type: "unsnoozeDetails",
					unsnoozeDetails: { unsnoozedAt: entry.time, unsnoozedBy: entry.userId ?? me.id },
				})])));
		}
		if (rest === "/notifications/subscribed/permission") {
			const state = await readState();
			const rids = await body();
			return json(
				Object.fromEntries(
					rids.map((rid: string) => [rid, subscriptionOf(rid, state) ?? "none"]),
				),
			);
		}
		if (rest === "/notifications/subscribed/checkgroup/permission") {
			const state = await readState();
			const rids = (await body()) as string[];
			return json(
				rids.filter((rid) =>
					state.groupSubscriptions[rid]?.users.includes(me.id),
				),
			);
		}
		if (rest === "/notifications/subscribed/all") {
			const state = await readState();
			return json({
				checks: Object.fromEntries(
					Object.keys(state.subscriptions).flatMap((rid) => {
						const severity = subscriptionOf(rid, state);
						return severity ? [[rid, severity]] : [];
					}),
				),
				pageToken: null,
			});
		}
		if (rest === "/notifications/subscribed/users") {
			const state = await readState();
			const rids = (await body()) as string[];
			const severity = url.searchParams.get("severity") ?? "MODERATE";
			const readable = await readableChecks(rids);
			return json(
				Object.fromEntries(
					rids.map((rid) => {
						if (!readable.has(rid)) return [rid, []];
						const users = new Set([
							...(state.checkSubscribers[rid]?.[severity]?.users ?? []),
							...subscribersAt(rid, [severity], state),
						]);
						return [rid, [...users]];
					}),
				),
			);
		}
		if (rest === "/notifications/subscribed/users/v2") {
			const state = await readState();
			const input = (await body()) ?? {};
			const rids = (input.checkRids ?? []) as string[];
			const severity = String(input.severity ?? "MODERATE");
			const readable = await readableChecks(rids);
			return json({
				subscribedUsersAndGroups: Object.fromEntries(
					rids.map((rid) => {
						if (!readable.has(rid)) return [rid, emptyPrincipals()];
						const existing = state.checkSubscribers[rid]?.[severity];
						const users = new Set([
							...(existing?.users ?? []),
							...subscribersAt(rid, severity === "MODERATE" ? [severity, "ALL"] : [severity], state),
						]);
						return [
							rid,
							{ users: [...users], groups: [...(existing?.groups ?? [])] },
						];
					}),
				),
			});
		}
		if (rest === "/notifications/subscribed/checkgroup/users") {
			const state = await readState();
			const input = (await body()) ?? {};
			const rids = (input.checkGroupRids ?? []) as string[];
			return json({
				subscribedUsersAndGroups: Object.fromEntries(
					rids.map((rid) => [
						rid,
						state.groupSubscriptions[rid] ?? { users: [], groups: [] },
					]),
				),
			});
		}
		if (method === "GET" && rest === "/notifications/manage/permission") {
			const viewRid = url.searchParams.get("monitoringViewRid");
			if (viewRid)
				return json(state.views.some((view) => view.rid === viewRid) && (await authorize(viewRid, WRITE)).allowed);
			const rid = url.searchParams.get("checkGroupRid");
			return json(rid ? (await groupPermission(rid)) === "MANAGE" : currentUser().isAdmin);
		}
		if (rest === "/checks/state/pause/all") {
			if (method === "POST") {
				const refused = adminOnly();
				if (refused) return refused;
				state.allPaused = true;
				await persist();
			}
			return json((await readState()).allPaused);
		}
		if (method === "POST" && rest === "/checks/state/unpause/all") {
			const refused = adminOnly();
			if (refused) return refused;
			state.allPaused = false;
			await persist();
			return json(null);
		}
		if (method === "POST" && rest === "/checks/state/pause") {
			const stored = await readState();
			return json(Object.fromEntries((await body()).map((rid: string) => [rid, stored.allPaused || stored.paused.includes(rid)])));
		}
		if (method === "POST" && rest.startsWith("/checks/state/pause/")) {
			const rid = rest.slice("/checks/state/pause/".length);
			await requireCheckWrite(decodeURIComponent(rid));
			if (!state.paused.includes(rid)) state.paused.push(rid);
			await persist();
			return json(null);
		}
		if (method === "POST" && rest.startsWith("/checks/state/unpause/")) {
			const rid = rest.slice("/checks/state/unpause/".length);
			await requireCheckWrite(decodeURIComponent(rid));
			state.paused = state.paused.filter((item) => item !== rid);
			await persist();
			return json(null);
		}
		if (rest === "/checks/v2/bulk/get") {
			const input = await body();
			const rids = ridsOf(input);
			return json(
				Object.fromEntries(
					(await visibleChecks())
						.filter((c) => rids.includes(c.checkRid))
						.map((c) => [c.checkRid, c]),
				),
			);
		}
		if (rest === "/checks/v2/available") {
			const canCreate = (await Promise.all(resources.filter((r) => r.type === "dataset").map((r) => canManageTarget(r.rid)))).some(Boolean);
			return json([
				...checkTypes.map((type) => ({
					...type,
					checkCategory: "STATUS",
					eventType: type.checkName === "freshness" ? "TRANSACTION" : "SCHEMA",
					validationInfos: [],
					parameterInfos: [],
					valueType: null,
					supportedTargetTypes: ["DATASET"],
					datasetArity: "ONE",
					columnArity: "ZERO",
					triggerTypes: ["EVENT"],
					isCheckCreationAllowed: canCreate,
					checkDescription: type.description,
				})),
				...monitorTemplates.map((template) => ({
					checkName: template.checkName,
					displayName: template.name,
					description: template.description,
					checkCategory: "STATUS",
					eventType: template.checkName === "schemaChange" ? "SCHEMA" : "TRANSACTION",
					validationInfos: [],
					parameterInfos: [],
					valueType: null,
					supportedTargetTypes: ["DATASET"],
					datasetArity: "ONE",
					columnArity: template.checkName === "nullPercentage" ? "ONE" : "ZERO",
					triggerTypes: ["EVENT"],
					isCheckCreationAllowed: false,
					checkDescription: template.description,
				})),
			]);
		}
		if (rest === "/checks/v2/hasManageAllChecksPermission") {
			const datasets = resources.filter((r) => r.type === "dataset");
			return json(datasets.length > 0 && (await Promise.all(datasets.map((r) => canManageTarget(r.rid)))).every(Boolean));
		}
		if (
			method === "GET" &&
			/^\/checks\/v2\/[^/]+\/hasManageCheckPermission$/.test(rest)
		)
			return json(await canManageTarget(decodeURIComponent(rest.split("/")[3])));
		if (method === "PUT" && rest === "/checks/v2/batch/filterByManageCheck") {
			const rids = ridsOf(await body());
			const allowed = await Promise.all(rids.map((rid) => canManageTarget(rid)));
			return json(rids.filter((_, index) => allowed[index]));
		}
		if (method === "GET" && rest === "/cron/validate") {
			const schedule = url.searchParams.get("schedule") ?? "";
			const nextRunTimes = computeNextCronRuns(schedule, 5);
			return json(
				nextRunTimes
					? { type: "success", success: { nextRunTimes } }
					: {
							type: "failure",
							failure: { error: "Invalid cron schedule expression" },
						},
			);
		}
		if (method === "POST" && rest === "/cron/getNextRunTimes") {
			const input = ((await body()) ?? {}) as {
				schedule?: string;
				timeZone?: string;
			};
			const count = Math.min(
				50,
				Math.max(1, Number(url.searchParams.get("numberOfRunTimes")) || 5),
			);
			const nextRunTimes = computeNextCronRuns(
				String(input.schedule ?? ""),
				count,
			);
			return json(
				nextRunTimes
					? { type: "success", success: { nextRunTimes } }
					: {
							type: "failure",
							failure: { error: "Invalid cron schedule expression" },
						},
			);
		}
		if (rest === "/checkgroups/all") return json((await visibleGroups()).map(groupView));
		if (method === "POST" && rest === "/checkgroups/permission") {
			const rids = ridsOf(await body());
			return json({
				checkGroupRidsToPermission: Object.fromEntries(
					await Promise.all(rids.map(async (rid) => [rid, await groupPermission(rid)])),
				),
			});
		}
		if (method === "POST" && rest === "/checkgroups/bulk/get") {
			const rids = ridsOf(await body());
			return json(
				Object.fromEntries(
					(await visibleGroups())
						.filter((group) => rids.includes(group.rid))
						.map((group) => [group.rid, groupView(group)]),
				),
			);
		}
		if (method === "POST" && rest === "/checkgroups") {
			const input = ((await body()) ?? {}) as Record<string, unknown>;
			const intent = String(input.checkGroupIntent ?? input.description ?? "");
			const rawSchedule = input.notificationSchedule as
				| { schedule?: string | null; timeZone?: string }
				| undefined;
			const group: CheckGroup = {
				rid: `ri.data-health.main.check-group.${crypto.randomUUID()}`,
				checkGroupName: String(input.checkGroupName ?? "Untitled check group"),
				description: intent,
				checkGroupIntent: intent,
				checkRids: ridsOf(input).filter((rid) =>
					allChecks().some((c) => c.checkRid === rid),
				),
				notifyOnFailureOnly:
					typeof input.notifyOnFailureOnly === "boolean"
						? input.notifyOnFailureOnly
						: false,
				notificationSchedule: {
					schedule:
						typeof rawSchedule?.schedule === "string"
							? rawSchedule.schedule
							: null,
					timeZone:
						typeof rawSchedule?.timeZone === "string"
							? rawSchedule.timeZone
							: "UTC",
				},
				permissions: [
					{
						checkGroupPermission: "MANAGE",
						allowedUsers: [me.id],
						allowedGroups: [],
					},
				],
				createdBy: me.id,
				createdAt: new Date().toISOString(),
			};
			state.groups.push(group);
			await persist();
			return json(groupView(group));
		}
		const groupPermMatch = rest.match(
			/^\/checkgroups\/(ri\.[^/]+)\/permission(?:\/(users|set))?$/,
		);
		if (groupPermMatch) {
			const rid = decodeURIComponent(groupPermMatch[1]);
			const sub = groupPermMatch[2];
			const group = state.groups.find((item) => item.rid === rid);
			if (!group || (method === "GET" && !(await canViewGroup(group))))
				return json(
					{
						errorCode: "NOT_FOUND",
						errorName: "CheckGroupsService:CheckGroupNotFound",
						errorInstanceId: crypto.randomUUID(),
						parameters: { checkGroupRid: rid },
					},
					{ status: 404 },
				);
			const grants = group.permissions ?? [
				{
					checkGroupPermission: "MANAGE" as const,
					allowedUsers: [group.createdBy || me.id],
					allowedGroups: [],
				},
			];
			if (method === "GET" && sub === "users")
				return json({ usersPermission: grants });
			if (method === "POST" && (sub === "set" || !sub)) {
				const denied = await groupDenied(rid, "MANAGE");
				if (denied) return denied;
				const input = ((await body()) ?? {}) as {
					usersToSetPermission?: CheckGroupPermissionGrant[];
					usersToRevokePermission?: { users?: string[]; groups?: string[] };
				};
				const revokeUsers = new Set(input.usersToRevokePermission?.users ?? []);
				const revokeGroups = new Set(
					input.usersToRevokePermission?.groups ?? [],
				);
				const byRole = new Map<
					"VIEW" | "EDIT" | "MANAGE",
					{ users: Set<string>; groups: Set<string> }
				>([
					["VIEW", { users: new Set(), groups: new Set() }],
					["EDIT", { users: new Set(), groups: new Set() }],
					["MANAGE", { users: new Set(), groups: new Set() }],
				]);
				for (const g of grants) {
					const role = byRole.get(g.checkGroupPermission);
					if (!role) continue;
					for (const u of g.allowedUsers)
						if (!revokeUsers.has(u)) role.users.add(u);
					for (const gr of g.allowedGroups)
						if (!revokeGroups.has(gr)) role.groups.add(gr);
				}
				for (const setGrant of input.usersToSetPermission ?? []) {
					for (const [, bucket] of byRole) {
						for (const u of setGrant.allowedUsers ?? []) bucket.users.delete(u);
						for (const gr of setGrant.allowedGroups ?? [])
							bucket.groups.delete(gr);
					}
					const target = byRole.get(setGrant.checkGroupPermission);
					if (!target) continue;
					for (const u of setGrant.allowedUsers ?? []) target.users.add(u);
					for (const gr of setGrant.allowedGroups ?? []) target.groups.add(gr);
				}
				group.permissions = [...byRole.entries()]
					.filter(([, b]) => b.users.size > 0 || b.groups.size > 0)
					.map(([checkGroupPermission, b]) => ({
						checkGroupPermission,
						allowedUsers: [...b.users],
						allowedGroups: [...b.groups],
					}));
				await persist();
				return json(null);
			}
		}
		const groupMatch = rest.match(
			/^\/checkgroups\/(ri\.[^/]+)(?:\/(add|remove|checks))?$/,
		);
		if (groupMatch) {
			const rid = decodeURIComponent(groupMatch[1]);
			const action = groupMatch[2];
			const group = state.groups.find((item) => item.rid === rid);
			if (!group || (method === "GET" && !(await canViewGroup(group))))
				return json(
					{
						errorCode: "NOT_FOUND",
						errorName: "CheckGroupsService:CheckGroupNotFound",
						errorInstanceId: crypto.randomUUID(),
						parameters: { checkGroupRid: rid },
					},
					{ status: 404 },
				);
			if (method === "GET" && action === "checks")
				return json(
					allChecks().filter((c) => group.checkRids.includes(c.checkRid)),
				);
			if (method !== "GET") {
				const denied = await groupDenied(rid, method === "DELETE" ? "MANAGE" : "EDIT");
				if (denied) return denied;
			}
			if (method === "POST" && action === "add") {
				const added = ridsOf(await body()).filter((checkRid) =>
					allChecks().some((c) => c.checkRid === checkRid),
				);
				group.checkRids = [...new Set([...group.checkRids, ...added])];
				await persist();
				return json(null);
			}
			if (method === "POST" && action === "remove") {
				const removed = ridsOf(await body());
				group.checkRids = group.checkRids.filter(
					(checkRid) => !removed.includes(checkRid),
				);
				await persist();
				return json(null);
			}
			if (method === "GET" && !action) return json(groupView(group));
			if (method === "POST" && !action) {
				const input = ((await body()) ?? {}) as Record<string, unknown>;
				if (typeof input.checkGroupName === "string")
					group.checkGroupName = input.checkGroupName;
				if (typeof input.description === "string") {
					group.description = input.description;
					group.checkGroupIntent = input.description;
				}
				if (typeof input.checkGroupIntent === "string") {
					group.checkGroupIntent = input.checkGroupIntent;
					group.description = input.checkGroupIntent;
				}
				if (typeof input.notifyOnFailureOnly === "boolean")
					group.notifyOnFailureOnly = input.notifyOnFailureOnly;
				if (
					input.notificationSchedule &&
					typeof input.notificationSchedule === "object"
				) {
					const sched = input.notificationSchedule as {
						schedule?: string | null;
						timeZone?: string;
					};
					group.notificationSchedule = {
						schedule:
							typeof sched.schedule === "string" ? sched.schedule : null,
						timeZone:
							typeof sched.timeZone === "string"
								? sched.timeZone
								: (group.notificationSchedule?.timeZone ?? "UTC"),
					};
				}
				await persist();
				return json(groupView(group));
			}
			if (method === "DELETE" && !action) {
				state.groups = state.groups.filter((item) => item.rid !== rid);
				await persist();
				return json(null);
			}
		}
		if (rest === "/monitors") return json([]);
		if (rest === "/summary") return json(summary());

		const bulkSubscription = /^\/notifications\/(subscribe|unsubscribe)\/users\/bulk$/.exec(rest);
		if (method === "POST" && bulkSubscription) {
			const add = bulkSubscription[1] === "subscribe";
			const input = ((await body()) ?? {}) as SubscriptionRequest & { requests?: SubscriptionRequest[] };
			const requests = Array.isArray(input)
				? input
				: input.requests ?? (input.checkRid || input.checkRids ? [input] : Object.entries(input).flatMap(([checkRid, request]) =>
					request && typeof request === "object"
						? [{ ...(request as SubscriptionRequest), checkRid }]
						: []));
			if (!Array.isArray(requests)) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
			const updates = requests.flatMap((request: SubscriptionRequest) => {
				if (!request || typeof request !== "object") return [];
				const rids = principalIds(request.checkRids ?? [request.checkRid]);
				const changed = subscriptionRequest(request, add);
				return rids.map((rid) => ({ rid, changed, severity: request.severity }));
			});
			if (!updates.length || (add && updates.some(({ severity }) => severity != null && severity !== "CRITICAL" && severity !== "MODERATE")))
				return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
			for (const { rid, changed } of updates) await requireCheckSubscription(rid, changed);
			for (const { rid, changed, severity } of updates)
				updateCheckSubscribers(rid, changed, add ? severity ?? "MODERATE" : undefined);
			await persist();
			return json(null);
		}
		const checkSubscription = /^\/notifications\/(subscribe|unsubscribe)\/users\/([^/]+)(?:\/v2)?$/.exec(rest);
		if (method === "POST" && checkSubscription) {
			const [, action, encodedRid] = checkSubscription;
			const add = action === "subscribe";
			const input = ((await body()) ?? {}) as SubscriptionRequest;
			const severity = url.searchParams.get("severity") ?? input.severity ?? "MODERATE";
			if (add && severity !== "CRITICAL" && severity !== "MODERATE")
				return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
			const changed = subscriptionRequest(input, add);
			await requireCheckSubscription(decodeURIComponent(encodedRid), changed);
			updateCheckSubscribers(decodeURIComponent(encodedRid), changed, add ? severity : undefined);
			await persist();
			return json(null);
		}
		if (
			method === "POST" &&
			rest.startsWith("/notifications/subscribe/checkgroup/users/")
		) {
			const groupRid = decodeURIComponent(
				rest.slice("/notifications/subscribe/checkgroup/users/".length),
			);
			const input = (await body()) ?? {};
			const toAdd = input.usersAndGroupsToSubscribe ?? input;
			if (state.groups.some((group) => group.rid === groupRid)) {
				const denied = await groupDenied(groupRid, "EDIT");
				if (denied) return denied;
			}
			const current = state.groupSubscriptions[groupRid] ?? {
				users: [],
				groups: [],
			};
			state.groupSubscriptions[groupRid] = {
				users: [...new Set([...current.users, ...(toAdd.users ?? [])])],
				groups: [...new Set([...current.groups, ...(toAdd.groups ?? [])])],
			};
			await persist();
			return json(null);
		}
		if (
			method === "POST" &&
			rest.startsWith("/notifications/unsubscribe/checkgroup/users/")
		) {
			const groupRid = decodeURIComponent(
				rest.slice("/notifications/unsubscribe/checkgroup/users/".length),
			);
			const input = (await body()) ?? {};
			const toRemove = input.usersAndGroupsToUnsubscribe ?? input;
			if (state.groups.some((group) => group.rid === groupRid)) {
				const denied = await groupDenied(groupRid, "EDIT");
				if (denied) return denied;
			}
			const current = state.groupSubscriptions[groupRid] ?? {
				users: [],
				groups: [],
			};
			state.groupSubscriptions[groupRid] = {
				users: current.users.filter(
					(item) => !(toRemove.users ?? []).includes(item),
				),
				groups: current.groups.filter(
					(item) => !(toRemove.groups ?? []).includes(item),
				),
			};
			await persist();
			return json(null);
		}
		if (
			method === "POST" &&
			rest.startsWith("/notifications/subscribe/checkgroup/")
		) {
			const groupRid = decodeURIComponent(
				rest.slice("/notifications/subscribe/checkgroup/".length),
			);
			const current = state.groupSubscriptions[groupRid] ?? {
				users: [],
				groups: [],
			};
			state.groupSubscriptions[groupRid] = {
				users: [...new Set([...current.users, me.id])],
				groups: current.groups,
			};
			await persist();
			return json(null);
		}
		if (
			method === "POST" &&
			rest.startsWith("/notifications/unsubscribe/checkgroup/")
		) {
			const groupRid = decodeURIComponent(
				rest.slice("/notifications/unsubscribe/checkgroup/".length),
			);
			const current = state.groupSubscriptions[groupRid];
			if (current)
				current.users = current.users.filter((item) => item !== me.id);
			await persist();
			return json(null);
		}
		if (method === "POST" && rest.startsWith("/notifications/subscribe/")) {
			const rid = decodeURIComponent(rest.slice("/notifications/subscribe/".length));
			const self = { users: [currentUser().id], groups: [] };
			await requireCheckSubscription(rid, self);
			updateCheckSubscribers(rid, self);
			setSubscription(rid, self.users, url.searchParams.get("severity") ?? "ALL");
			await persist();
			return json(null);
		}
		if (method === "POST" && rest.startsWith("/notifications/unsubscribe/")) {
			updateCheckSubscribers(
				decodeURIComponent(rest.slice("/notifications/unsubscribe/".length)),
				{ users: [me.id], groups: [] },
			);
			await persist();
			return json(null);
		}
		if (method === "POST" && rest === "/checks/v2") {
			const rid = `ri.data-health.main.check.${crypto.randomUUID()}`;
			const check = buildCheck(await body(), rid);
			state.checks.push(check);
			syncCheckGroups(rid, check.groups);
			await persist();
			await evaluateChecks([check]);
			return json(rid);
		}
		if (method === "POST" && rest === "/checks/v2/bulk") {
			const input = await body();
			const requests = Array.isArray(input) ? input : (input.checks ?? []);
			const created = requests.map((request: Record<string, unknown>) => {
				const rid = `ri.data-health.main.check.${crypto.randomUUID()}`;
				const check = buildCheck(request, rid);
				state.checks.push(check);
				syncCheckGroups(rid, check.groups);
				return check;
			});
			await persist();
			await evaluateChecks(created);
			return json(created.map((check) => check.checkRid));
		}
		if (method === "DELETE" && rest === "/checks/v2/bulk") {
			const input = await body();
			const removed = Array.isArray(input) ? input : (input?.checkRids ?? []);
			await requireCheckWrite(removed);
			for (const rid of removed) await removeCheck(rid);
			return json(null);
		}
		if (method === "POST" && rest === "/checks/v2/by-dataset/bulk") {
			const input = await body();
			const datasets = Array.isArray(input)
				? input
				: (input?.datasetRids ?? []);
			const checks = await visibleChecks();
			return json(
				Object.fromEntries(
					datasets.map((rid: string) => [
						rid,
						checks
							.filter((check) => check.datasetRid === rid || check.participants.some((participant) => participant.datasetRid === rid))
							.map((check) => check.checkRid),
					]),
				),
			);
		}
		if (method === "GET" && rest.startsWith("/checks/v2/by-agent/")) {
			const rid = decodeURIComponent(rest.slice("/checks/v2/by-agent/".length));
			return json((await visibleChecks()).filter((check) => ridIncludesRuleTarget(check.subjects, rid) || ridIncludesRuleTarget(check.participants, rid)));
		}
		if (method === "GET" && rest.startsWith("/checks/v2/by-table/")) {
			const rid = decodeURIComponent(rest.slice("/checks/v2/by-table/".length));
			const branchId = url.searchParams.get("branchId");
			return json((await visibleChecks()).filter((check) => (check.datasetRid === rid || ridIncludesRuleTarget(check.subjects, rid)) && (!branchId || check.branchId === branchId)));
		}
		if (method === "POST" && rest === "/checks/v2/by-schedule/bulk") {
			const input = await body();
			const scheduleRids: string[] = Array.isArray(input)
				? input
				: (input?.scheduleRids ?? []);
			const checks = await visibleChecks();
			return json(
				Object.fromEntries(
					scheduleRids.map((scheduleRid) => [
						scheduleRid,
						checks
							.filter(
								(check) =>
									(check.schedule as { scheduleRid?: string } | undefined)
										?.scheduleRid === scheduleRid,
							)
							.map((check) => check.checkRid),
					]),
				),
			);
		}
		if (method === "POST" && /^\/checks\/v2\/[^/]+$/.test(rest)) {
			const rid = rest.split("/")[3];
			const current = allChecks().find((check) => check.checkRid === rid);
			if (!current) return notFound(rid);
			await requireCheckWrite(rid);
			if (!state.checks.some((item) => item.checkRid === rid))
				state.checks.push(current);
			const existing =
				state.checks.find((item) => item.checkRid === rid) ?? current;
			const input = await body();
			Object.assign(
				existing,
				Object.fromEntries(
					editableFields
						.filter((field) => field in input)
						.map((field) => [field, input[field]]),
				),
			);
			if (Array.isArray(input.groups)) syncCheckGroups(rid, input.groups);
			await persist();
			return json(null);
		}
		if (method === "DELETE" && /^\/checks\/v2\/[^/]+$/.test(rest)) {
			const rid = rest.split("/")[3];
			if (!allChecks().some((check) => check.checkRid === rid))
				return notFound(rid);
			await requireCheckWrite(rid);
			await removeCheck(rid);
			return json(null);
		}
		const upgradeGroupMatch = rest.match(
			/^\/monitoring\/v2\/check-groups\/([^/]+)\/upgrade$/,
		);
		if (method === "POST" && upgradeGroupMatch) {
			const groupRid = decodeURIComponent(upgradeGroupMatch[1]);
			const group = state.groups.find((item) => item.rid === groupRid);
			if (!group)
				return json(
					{
						errorCode: "NOT_FOUND",
						errorName: "CheckGroupsService:CheckGroupNotFound",
						errorInstanceId: crypto.randomUUID(),
						parameters: { checkGroupRid: groupRid },
					},
					{ status: 404 },
				);
			const denied = await groupDenied(groupRid, "EDIT");
			if (denied) return denied;
			const input = ((await body()) ?? {}) as { parentFolderRid?: string };
			const parentFolderRid =
				typeof input.parentFolderRid === "string" &&
				byRid(input.parentFolderRid)
					? input.parentFolderRid
					: defaultProjectRid();
			const view: MonitoringView = {
				rid: `ri.data-health.main.monitoring-view.${crypto.randomUUID()}`,
				name: group.checkGroupName,
				description: group.description ?? "",
				parentFolderRid,
				checks: [...group.checkRids],
				createdAt: new Date().toISOString(),
			};
			state.views.push(view);
			group.monitoringViewRid = view.rid;
			resources.push({
				rid: view.rid,
				name: view.name,
				type: "monitoring-view" as never,
				parent: parentFolderRid,
				createdBy: me.id,
				createdAt: view.createdAt,
				updatedAt: view.createdAt,
				description: view.description,
			});
			scheduleFlush();
			await persist();
			return json({
				monitoringViewRid: view.rid,
				description: view.description,
			});
		}
		if (method === "POST" && rest === "/monitoring/v2/views") {
			const input = await body();
			const view: MonitoringView = {
				rid: `ri.data-health.main.monitoring-view.${crypto.randomUUID()}`,
				name: String(input.name ?? "Untitled monitoring view"),
				description: String(input.description ?? ""),
				parentFolderRid: String(input.parentFolderRid ?? ""),
				checks: input.checks ?? [],
				createdAt: new Date().toISOString(),
			};
			if (typeof input.enableExternalNotificationsForLegacyHealthChecks === "boolean") view.enableExternalNotificationsForLegacyHealthChecks = input.enableExternalNotificationsForLegacyHealthChecks;
			state.views.push(view);
			resources.push({
				rid: view.rid,
				name: view.name,
				type: "monitoring-view" as never,
				parent: byRid(view.parentFolderRid)
					? view.parentFolderRid
					: defaultProjectRid(),
				createdBy: me.id,
				createdAt: view.createdAt,
				updatedAt: view.createdAt,
				description: view.description,
			});
			scheduleFlush();
			await persist();
			return json({
				monitoringViewRid: view.rid,
				description: view.description,
			});
		}
		const viewChecksMatch = rest.match(/^\/monitoring\/checks\/([^/]+)\/(add|remove)$/);
		if (method === "POST" && viewChecksMatch) {
			const viewRid = decodeURIComponent(viewChecksMatch[1]);
			const view = state.views.find((item) => item.rid === viewRid);
			if (!view) return notFound(viewRid);
			const checkRids = ridsOf(await body());
			if (viewChecksMatch[2] === "add") {
				const readable = await readabilityFor();
				const requested = new Set(checkRids);
				const added = allChecks().filter((check) => requested.has(check.checkRid) && readable(check.datasetRid));
				view.checks = [...new Set([...view.checks, ...checkRids.filter((rid) => added.some((check) => check.checkRid === rid))])];
			} else {
				view.checks = view.checks.filter((rid) => !checkRids.includes(rid));
			}
			await persist();
			return json(null);
		}
		const actionMatch = rest.match(/^\/monitoring\/v2\/monitoring-view\/([^/]+)\/severities\/([^/]+)\/actions\/(add|remove)$/);
		if (method === "POST" && actionMatch) {
			const view = state.views.find((item) => item.rid === decodeURIComponent(actionMatch[1]));
			if (!view) return notFound(actionMatch[1]);
			const severity = decodeURIComponent(actionMatch[2]);
			const input = (await body()) ?? {};
			if (!view.defaultActions) view.defaultActions = {};
			const actions = view.defaultActions;
			const current = actions[severity] ?? [];
			const sameAction = (item: unknown) => {
				const existing = item as { action: unknown };
				return JSON.stringify(existing.action) === JSON.stringify(input);
			};
			actions[severity] = actionMatch[3] === "add" ? [...current.filter((item) => !sameAction(item)), { action: input, triggerUpToAndIncluding: url.searchParams.get("triggerUpToAndIncluding"), ignoreReportsWithIncidents: url.searchParams.get("ignoreReportsWithIncidents"), disableResolutionNotifications: url.searchParams.get("disableResolutionNotifications") }] : current.filter((item) => !sameAction(item));
			await persist();
			return json(null);
		}
		if (method === "POST" && rest === "/monitoring/v2/enrollment-level-views") {
			const input = (await body()) ?? {};
			const view = addView(input, Array.isArray(input.checks) ? input.checks : []);
			state.enrollmentViews.push(view.rid);
			await persist();
			return json({ monitoringViewRid: view.rid });
		}
		if (method === "POST" && rest === "/monitoring/v2/enrollment-level-views/get") {
			const input = (await body()) ?? {};
			const selection = input.monitoringViewRids ?? (Array.isArray(input) ? input : undefined);
			const rids = selection === undefined ? undefined : new Set(ridsOf(selection));
			return json({ monitoringViews: state.views.filter((view) => state.enrollmentViews.includes(view.rid) && (rids === undefined || rids.has(view.rid))) });
		}
		if (method === "DELETE" && rest.startsWith("/monitoring/v2/enrollment-level-views/")) {
			const rid = decodeURIComponent(rest.slice("/monitoring/v2/enrollment-level-views/".length));
			if (!state.enrollmentViews.includes(rid)) return notFound(rid);
			state.enrollmentViews = state.enrollmentViews.filter((item) => item !== rid);
			state.views = state.views.filter((view) => view.rid !== rid);
			state.rules = state.rules.filter((rule) => rule.monitoringViewRid !== rid);
			delete state.viewSubscriptions[rid];
			for (const group of state.groups) {
				if (group.monitoringViewRid === rid) group.monitoringViewRid = null;
			}
			const resourceIndex = resources.findIndex((resource) => resource.rid === rid);
			if (resourceIndex >= 0) resources.splice(resourceIndex, 1);
			pruneHistory();
			scheduleFlush();
			await persist();
			return json(null);
		}
		const updateViewMatch = rest.match(/^\/monitoring\/v2\/views\/([^/]+)$/);
		if (method === "POST" && updateViewMatch) {
			const view = state.views.find((item) => item.rid === decodeURIComponent(updateViewMatch[1]));
			if (!view) return notFound(updateViewMatch[1]);
			const input = (await body()) ?? {};
			if (typeof input.name === "string") view.name = input.name;
			if (typeof input.description === "string") view.description = input.description;
			if (Array.isArray(input.checks)) view.checks = input.checks;
			if (typeof input.enableExternalNotificationsForLegacyHealthChecks === "boolean") view.enableExternalNotificationsForLegacyHealthChecks = input.enableExternalNotificationsForLegacyHealthChecks;
			const resource = byRid(view.rid);
			if (resource) { resource.name = view.name; resource.description = view.description; resource.updatedAt = new Date().toISOString(); scheduleFlush(); }
			await persist();
			return json({ monitoringViewRid: view.rid, description: view.description });
		}
		if (method === "POST" && rest === "/monitoring/views") {
			const input = (await body()) ?? {};
			const view = addView({ ...input, name: input.name ?? input.monitoringViewName }, ridsOf(input));
			if (typeof input.enableExternalNotificationsForLegacyHealthChecks === "boolean") view.enableExternalNotificationsForLegacyHealthChecks = input.enableExternalNotificationsForLegacyHealthChecks;
			await persist();
			return json({ monitoringViewRid: view.rid, description: view.description });
		}
		if (method === "PUT" && rest === "/monitoring/views/bulk") {
			const rids = ridsOf(await body());
			return json({ monitoringViews: Object.fromEntries(state.views.filter((view) => rids.includes(view.rid)).map((view) => [view.rid, monitoringViewResponse(view)])) });
		}
		const legacyAggregate = rest.match(/^\/monitoring\/(check-groups|views)\/([^/]+)\/(aggregate|overview)$/);
		if (legacyAggregate) {
			const [, kind, encodedRid, action] = legacyAggregate;
			const rid = decodeURIComponent(encodedRid);
			if (kind === "views" ? !state.views.some((view) => view.rid === rid) : !state.groups.some((group) => group.rid === rid)) return notFound(rid);
			const checks = kind === "views" ? checksForView(rid) : allChecks().filter((check) => state.groups.find((group) => group.rid === rid)?.checkRids.includes(check.checkRid));
			if (action === "aggregate" && method === "POST") {
				const input = (await body()) ?? {};
				return json(aggregateReports(checks, input.filter ?? input));
			}
			if (action === "overview" && method === "GET") {
				const view = state.views.find((item) => item.rid === rid);
				return json({ monitoringOverview: aggregateReports(checks), checkGroupRid: kind === "check-groups" ? rid : undefined, monitoringViewRid: view?.rid, monitoringView: view ? monitoringViewResponse(view) : undefined });
			}
		}
		const association = rest.match(/^\/monitoring\/views\/([^/]+)\/check-groups\/(associate|dissociate)\/([^/]+)$/);
		if (method === "POST" && association) {
			const viewRid = decodeURIComponent(association[1]);
			const group = state.groups.find((item) => item.rid === decodeURIComponent(association[3]));
			if (!state.views.some((view) => view.rid === viewRid)) return notFound(viewRid);
			if (!group) return notFound(association[3]);
			const refused = await groupDenied(group.rid, "EDIT");
			if (refused) return refused;
			if (association[2] === "associate") group.monitoringViewRid = viewRid;
			else if (group.monitoringViewRid === viewRid) group.monitoringViewRid = null;
			await persist();
			return json(null);
		}
		const viewSubMatch = rest.match(
			/^\/monitoring\/v2\/monitoring-view\/([^/]+)\/severities\/([^/]+)\/actions\/(subscribe|unsubscribe)$/,
		);
		if (method === "POST" && viewSubMatch) {
			const viewRid = decodeURIComponent(viewSubMatch[1]);
			if (!state.views.some((view) => view.rid === viewRid)) return notFound(viewRid);
			const severity = decodeURIComponent(viewSubMatch[2]);
			const action = viewSubMatch[3];
			const others = (state.viewSubscriptions[viewRid] ?? []).filter((value) => {
				const entry = viewSubscriptionEntry(viewRid, value);
				return entry.userId !== me.id || entry.severity !== severity;
			});
			state.viewSubscriptions[viewRid] = action === "subscribe" ? [...others, `${severity}/${me.id}`] : others;
			await persist();
			return json(null);
		}

		if (method === "POST" && rest === "/monitoring/global/statuses") {
			const input = (await body()) ?? {};
			const filter = input.filter ?? {};
			const includes = (values: unknown, value: string) =>
				!Array.isArray(values) || !values.length || values.includes(value);
			const containers = [...(filter.projectRids ?? []), ...(filter.folderRids ?? [])];
			const targets = state.rules.flatMap((rule) =>
				checksForRule(rule).map((check) => {
					const evaluation = latestEvaluations(check, 1)[0];
					const firing = evaluation && ["FAILED", "ERROR"].includes(evaluation.status);
					return {
						monitorRuleRid: rule.rid,
						monitorName: rule.name,
						target: { rid: check.datasetRid, type: rule.targetType },
						status: firing
							? { type: "firing", firing: { severity: firingSeverity(rule) } }
							: { type: "passing", passing: {} },
						statusUpdatedAt: evaluation?.evaluatedAt ?? rule.createdAt,
					};
				}),
			).filter((report) => {
				if (!includes(filter.targetRids, report.target.rid) || !includes(filter.targetTypes, report.target.type)) return false;
				if (containers.length && !containers.some((rid) => datasetsUnder(rid).includes(report.target.rid))) return false;
				if (Array.isArray(filter.monitorStatusesV2) && filter.monitorStatusesV2.length && !filter.monitorStatusesV2.some((status: { type?: string; firing?: { severity?: string } }) => status.type === report.status.type && (!status.firing?.severity || status.firing.severity === report.status.firing?.severity))) return false;
				return true;
			});
			const offset = Math.max(0, Number.parseInt(input.pageToken, 10) || 0);
			const limit = Math.min(500, Math.max(1, Number(input.limit) || 100));
			return json({ statusReports: targets.slice(offset, offset + limit), pageToken: offset + limit < targets.length ? String(offset + limit) : null });
		}

		if (method === "DELETE" && rest === "/monitoring/v2/monitoring/rules") {
			const input = await body();
			const rids = new Set(ridsOf(input?.monitorRuleRids ?? input));
			await requireWrite(...new Set(state.rules.filter((rule) => rids.has(rule.rid)).map((rule) => rule.monitoringViewRid)));
			state.rules = state.rules.filter((rule) => !rids.has(rule.rid));
			pruneHistory();
			await persist();
			return json(null);
		}
		if (method === "POST" && ["/monitoring/v2/target/rules/v2", "/monitoring/v2/targets/rules/v2"].includes(rest)) {
			const input = (await body()) ?? {};
			const targets = targetRidsOf(input.targetRids ?? input.targetRid);
			const readable = await readabilityFor();
			return json({ monitorRules: Object.fromEntries(targets.map((rid) => [rid, state.rules.filter((rule) => readable(rule.monitoringViewRid) && checksForRule(rule).some((check) => check.datasetRid === rid)).map(restMonitorRuleView)])) });
		}
		const ruleTargetsMatch = rest.match(/^\/monitoring\/v2\/monitoring-view\/([^/]+)\/rules\/targets$/);
		if (method === "POST" && ruleTargetsMatch) {
			const input = (await body()) ?? {};
			const targets = targetRidsOf(input.targetRids);
			const viewRid = decodeURIComponent(ruleTargetsMatch[1]);
			return json({ monitorRules: Object.fromEntries(targets.map((rid) => [rid, state.rules.filter((rule) => rule.monitoringViewRid === viewRid && checksForRule(rule).some((check) => check.datasetRid === rid)).map(restMonitorRuleView)])) });
		}
		const parts = rest.split("/").filter(Boolean);
		if (method === "POST" && rest === "/monitoring/v2/templates/latest") {
			const templates = (await kvGet<typeof monitorTemplates>("data-health", "monitor-templates")) ?? monitorTemplates;
			const input = await body();
			const rids = ridsOf(input?.rids ?? input?.templateRids ?? input);
			return json({
				monitorTemplates: Object.fromEntries(
					templates
						.filter(
							(template) =>
								!rids.length || rids.includes(template.templateRid),
						)
						.map((template) => [template.templateRid, template]),
				),
			});
		}
		if (method === "POST" && rest === "/monitoring/v2/monitoring/rules/batch") {
			const input = await body();
			const rids = new Set(ridsOf(input?.monitorRuleRids ?? input));
			const readable = await readabilityFor();
			return json({
				monitorRules: Object.fromEntries(
					state.rules
						.filter((rule) => rids.has(rule.rid) && readable(rule.monitoringViewRid))
						.map((rule) => [rule.rid, restMonitorRuleView(rule)]),
				),
			});
		}
		const ruleUpdateMatch = rest.match(
			/^\/monitoring\/v2\/monitoring-view\/([^/]+)\/rules\/([^/]+)$/,
		);
		if (method === "POST" && ruleUpdateMatch) {
			const viewRid = decodeURIComponent(ruleUpdateMatch[1]);
			const ruleRid = decodeURIComponent(ruleUpdateMatch[2]);
			const existing = state.rules.find(
				(rule) => rule.monitoringViewRid === viewRid && rule.rid === ruleRid,
			);
			if (!existing) return notFound(ruleRid);
			const input = await body();
			if (typeof input?.monitorName === "string")
				existing.name = input.monitorName;
			else if (typeof input?.name === "string") existing.name = input.name;
			if (typeof input?.monitorDescription === "string")
				existing.description = input.monitorDescription;
			else if (typeof input?.description === "string")
				existing.description = input.description;
			if (input && "scope" in input) existing.scope = input.scope;
			if (input && "condition" in input) existing.condition = input.condition;
			if (input && "monitorRuleSop" in input)
				existing.monitorRuleSop = input.monitorRuleSop;
			existing.updatedBy = me.id;
			existing.updatedAt = new Date().toISOString();
			pruneHistory();
			await persist();
			await evaluateChecks(checksForRule(existing));
			return json(restMonitorRuleView(existing));
		}
		const ruleScopeMatch = rest.match(
			/^\/monitoring\/v2\/monitoring-view\/([^/]+)\/rules$/,
		);
		if (method === "POST" && ruleScopeMatch) {
			const viewRid = decodeURIComponent(ruleScopeMatch[1]);
			const input = await body();
			const rids = new Set<string>(input?.monitorRuleRids ?? []);
			return json({
				monitorRules: state.rules
					.filter(
						(rule) =>
							rule.monitoringViewRid === viewRid &&
							(!rids.size || rids.has(rule.rid)),
					)
					.map(restMonitorRuleView),
			});
		}
		if (method === "PUT" && ruleScopeMatch) {
			const viewRid = decodeURIComponent(ruleScopeMatch[1]);
			if (!state.views.some((view) => view.rid === viewRid))
				return notFound(viewRid);
			const input = await body();
			const created = (input.requests ?? []).map(
				(request: Record<string, unknown>): MonitorRule => {
					const template = monitorTemplates.find(
						(item) => item.templateRid === request.templateRid,
					);
					return {
						rid: `ri.data-health.main.monitor-rule.${crypto.randomUUID()}`,
						monitoringViewRid: viewRid,
						name: String(
							request.monitorName || template?.name || "Untitled rule",
						),
						description: String(request.monitorDescription ?? ""),
						targetType: String(request.targetType ?? "DATASET"),
						templateRid: String(request.templateRid ?? ""),
						templateVersion: Number(request.templateVersion ?? 1),
						scope: request.scope,
						condition: request.condition,
						monitorRuleSop: request.monitorRuleSop,
						createdBy: me.id,
						createdAt: new Date().toISOString(),
					};
				},
			);
			state.rules.push(...created);
			for (const rule of created) ensureRuleMonitor(rule);
			await persist();
			await evaluateChecks(created.flatMap(checksForRule));
			return json({ monitorRules: created.map(restMonitorRuleView) });
		}
		if (method === "DELETE" && ruleScopeMatch) {
			const viewRid = decodeURIComponent(ruleScopeMatch[1]);
			const input = await body();
			const removed = new Set<string>(input?.monitorRuleRids ?? []);
			state.rules = state.rules.filter(
				(rule) => rule.monitoringViewRid !== viewRid || !removed.has(rule.rid),
			);
			pruneHistory();
			await persist();
			return json(null);
		}
		if (method === "GET" && rest === "/monitoring/v2/monitoring-view/apollo-event-receivers") {
			const readable = await readabilityFor();
			const actions = state.views.filter((view) => readable(view.rid)).flatMap((view) => Object.values(view.defaultActions ?? {}).flat());
			return json({ eventReceivers: actions.map((action) => (action as { action?: { eventReceiver?: unknown } }).action?.eventReceiver).filter(Boolean) });
		}
		if (method !== "GET") return undefined;
		if (parts[0] === "monitoring" && parts[1] === "views" && parts[2]) {
			const view = state.views.find((item) => item.rid === parts[2]);
			if (!view) return notFound(parts[2]);
			return json({ monitoringView: monitoringViewResponse(view) });
		}
		if (parts[0] === "monitoring" && parts[1] === "v2") {
			if (parts[2] === "monitoring-view" && parts[4]?.startsWith("can-manage"))
				return json(await canManageTarget(parts[3]));
			if (parts[2] === "monitoring-view" && parts[4] === "rules")
				return json({
					monitorRules: state.rules
						.filter((rule) => rule.monitoringViewRid === parts[3])
						.map(restMonitorRuleView),
				});
			if (parts[2] === "target-types" && parts[4] === "templates") {
				const templates = (await kvGet<typeof monitorTemplates>("data-health", "monitor-templates")) ?? monitorTemplates;
				return json({
					availableTemplates: templates.filter(
						(template) => template.targetType === parts[3],
					),
				});
			}
			if (parts[2] === "target-types" && (parts[4] === "scopes" || parts[4] === "exclude-scopes")) {
				const key = parts[4] === "scopes" ? "monitor-scopes" : "monitor-exclude-scopes";
				const scopes = (await kvGet<Record<string, string[]>>("data-health", key)) ?? { DATASET: ["SINGLE_TARGET_SCOPE", "PROJECT_SCOPE", "FOLDER_SCOPE"] };
				return json({ availableScopes: scopes[parts[3]] ?? [] });
			}
			return undefined;
		}
		if (parts[0] !== "checks" || parts[1] !== "v2") return undefined;
		if (parts[2] === "by-schedule" && parts.length === 4)
			return json(
				(await visibleChecks()).filter(
					(check) =>
						(check.schedule as { scheduleRid?: string } | undefined)
							?.scheduleRid === parts[3],
				),
			);

		if (parts.length === 4) {
			const [, , datasetRid, branchId] = parts;
			const exists = branches.some(
				(b) => b.datasetRid === datasetRid && b.id === branchId,
			);
			if (!exists) return json([]);
			return json(
				allChecks().filter(
					(c) => c.datasetRid === datasetRid && c.branchId === branchId,
				),
			);
		}

		if (parts.length === 3) {
			const check = (await visibleChecks()).find((c) => c.checkRid === parts[2]);
			return check ? json(check) : notFound(parts[2]);
		}

		return undefined;
	},
};

export default svc;
