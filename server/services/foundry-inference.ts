import { kvGet, kvWriter } from "../db";
import { AccessDeniedError, actsForOrganization, assertAccess, authorize, governedRid, READ, readabilityFor, WRITE } from "../lib/access";
import { getUser } from "../lib/accounts";
import { type CurrentUser, currentUser, fallbackUser } from "../lib/current-user";
import { endpointNotFound, permissionDenied } from "../lib/conjure";
import { previewRows } from "../lib/dataset-rows";
import {
	byRid,
	childrenOf,
	me,
	type Rid,
	scheduleFlush,
	schemaOf,
} from "../lib/store";
import { type Ctx, json, type Service } from "../router";
import { answerText } from "../lib/llm-completion";
import { catalog, findModel, findModelByRid } from "../lib/llm-providers";

type Json = Record<string, any>;
type Scope = { scopingEntityRid: string; configScopeType: string };
type ScanMatch = {
	matchConditionRid: string;
	columnName: string;
	percentage: number;
};

type ScanRecord = {
	datasetScanFsmId: string;
	triggerQueryRid: string;
	datasetRid: string;
	status: string;
	startedAtMillis: number;
	completedAtMillis?: number;
	matches: ScanMatch[];
};
type PostScanActionRecord = {
	id: string;
	inferenceActionRid: string;
	actionType: string;
	createdTimeMillis: number;
	createdUserId: string;
	processedDatasetRids: string[];
	failedDatasetRids: string[];
	completedAtMillis: number;
	status: "COMPLETE" | "FAILED";
	outputRid?: string;
};
type TriggerQuery = {
	triggerQueryRid: string;
	triggerQueryRecord: Json;
	triggerQueryProgress: {
		completionTimestampMillis?: number;
		cancellingUserId?: string;
		triggerQueryDecompositionStatus:
			| "COLLECTING_DATASETS"
			| "ALL_DATASETS_COLLECTED";
	};
	postScanActionRecords?: PostScanActionRecord[];
};
type State = {
	matchConditions: Record<string, Json & { scope: Scope }>;
	inferenceActions: Record<string, Json & { scope: Scope }>;
	configs: Record<string, Json>;
	triggerQueries: Record<string, TriggerQuery>;
	records: Record<string, ScanRecord>;
};

const prefix = "/foundry-inference/api";
const namespace = "foundry-inference";
const stored = await kvGet<State>(namespace, "state");
const state: State = {
	matchConditions: stored?.matchConditions ?? {},
	inferenceActions: stored?.inferenceActions ?? {},
	configs: stored?.configs ?? {},
	triggerQueries: stored?.triggerQueries ?? {},
	records: stored?.records ?? {},
};
const save = kvWriter(namespace, "state", () => state);

const rid = (type: string) =>
	`ri.inference.main.${type}.${crypto.randomUUID()}`;
const stamp = () => Date.now();
const same = (a: Scope, b?: Scope) =>
	a.scopingEntityRid === b?.scopingEntityRid &&
	a.configScopeType === b?.configScopeType;

const metadataFor = (
	name: string,
	description: string | undefined,
	previous?: Json,
) => ({
	creationUserId: previous?.creationUserId ?? me.id,
	creationTimestampMillis: previous?.creationTimestampMillis ?? stamp(),
	description: description ?? "",
	inferenceResourceName: name,
	lastEditTimestampMillis: stamp(),
	lastEditUserId: me.id,
	lastSemanticEditTimestampMillis: stamp(),
	lastSemanticEditUserId: me.id,
});

const nameKeys = ["matchConditionName", "inferenceActionName"];
const ridKeys: Record<string, string> = {
	matchConditionName: "matchConditionRid",
	inferenceActionName: "inferenceActionRid",
};

const materialize = (request: Json, id: string, previous?: Json) => {
	const type = request.type as string;
	const body = { ...(request[type] ?? {}) };
	const nameKey = nameKeys.find((key) => key in body) ?? nameKeys[0];
	const { [nameKey]: name, description, ...rest } = body;
	return {
		type,
		[type]: {
			...rest,
			[ridKeys[nameKey]]: id,
			metadata: metadataFor(
				name ?? previous?.[type]?.metadata?.inferenceResourceName ?? "",
				description,
				previous?.[type]?.metadata,
			),
		},
	};
};

const wireOf = (entry: Json) => {
	const { scope: _scope, ...wire } = entry;
	return wire;
};

const usedBy = (id: string, key: "matchConditions" | "inferenceActions") =>
	Object.values(state.configs).some((config) =>
		(config.inferenceLogicSpecs ?? []).some((spec: Json) =>
			(spec[key] ?? []).includes(id),
		),
	);

const assertScopeMember = (scopeRid: unknown) => {
	if (typeof scopeRid !== "string" || !scopeRid.startsWith("ri.multipass..organization.") || actsForOrganization(scopeRid)) return;
	throw new AccessDeniedError({ allowed: false, resource: scopeRid, operation: WRITE, reason: "role" });
};

const entryDecision = async (entry: Json & { scope: Scope }) => {
	const scopeRid = entry.scope?.scopingEntityRid ?? "";
	if (governedRid(scopeRid)) return authorize(scopeRid, WRITE);
	const user = currentUser();
	const allowed = user.isAdmin || entry[entry.type]?.metadata?.creationUserId === user.id;
	return { allowed, resource: scopeRid, operation: WRITE, reason: "role" as const };
};

const registry = (
	table: "matchConditions" | "inferenceActions",
	names: {
		put: string;
		get: string;
		forScope: string;
		all: string;
		update: string;
		del: string;
		delScope: string;
		list: string;
		ridList: string;
		ridOne: string;
		item: string;
		deleted: string;
		undeletable: string;
		request: string;
		updated: string;
	},
) => {
	const entries = state[table];
	const allowed = async (entry: { scope?: Scope }, operation: string) =>
		!entry.scope?.scopingEntityRid ||
		(await authorize(entry.scope.scopingEntityRid, operation)).allowed;
	const readable = async (found: Array<Json & { scope: Scope }>) => {
		const decisions = await Promise.all(found.map((entry) => mayRead(entry.scope?.scopingEntityRid, entry[entry.type]?.metadata?.creationUserId)));
		return found.filter((_entry, index) => decisions[index]).map(wireOf);
	};
	return async (ctx: Ctx, path: string) => {
		const body = (await ctx.body()) as Json;
		if (path === `/${names.put}`) {
			assertScopeMember(body.scope?.scopingEntityRid);
			if (!(await allowed({ scope: body.scope }, WRITE))) return permissionDenied();
			const id = rid(
				names.ridOne === "matchConditionRid"
					? "match-condition"
					: "inference-action",
			);
			entries[id] = {
				...materialize(body[names.request], id),
				scope: body.scope,
			};
			await save();
			return json({ [names.ridOne]: id });
		}
		if (path === `/${names.get}`) {
			const stored = (await kvGet<State>(namespace, "state"))?.[table] ?? entries;
			return json({
				[names.list]: await readable(
					(body[names.ridList] ?? []).map((id: string) => stored[id]).filter(Boolean),
				),
			});
		}
		if (path === `/${names.forScope}`) {
			return json({
				[names.list]: await readable(
					Object.values(entries).filter((entry) => same(body.scope, entry.scope)),
				),
			});
		}
		if (path === `/${names.all}`) {
			const stored = (await kvGet<State>(namespace, "state"))?.[table] ?? entries;
			return json({ [names.list]: await readable(Object.values(stored)) });
		}
		if (path === `/${names.update}`) {
			const id = body[names.ridOne];
			const current = entries[id];
			if (!current) return notFound(names.ridOne);
			const decision = await entryDecision(current);
			if (!decision.allowed) throw new AccessDeniedError(decision);
			entries[id] = {
				...materialize(body[names.updated], id, current),
				scope: current.scope,
			};
			await save();
			return json({ [names.item]: wireOf(entries[id]) });
		}
		if (path === `/${names.del}` || path === `/${names.delScope}`) {
			const targets =
				path === `/${names.del}`
					? ((body[names.ridList] as string[]) ?? [])
					: Object.entries(entries)
							.filter(([, entry]) => same(body.scope, entry.scope))
							.map(([id]) => id);
			const deleted: string[] = [];
			const blocked: Record<string, Json> = {};
			for (const id of targets) {
				if (!entries[id]) continue;
				if (!(await entryDecision(entries[id])).allowed) {
					blocked[id] = { type: "permissionDenied", permissionDenied: {} };
					continue;
				}
				if (usedBy(id, table)) {
					blocked[id] = {
						type: "resourceUsedInAutoInferencePolicy",
						resourceUsedInAutoInferencePolicy: {},
					};
					continue;
				}
				delete entries[id];
				deleted.push(id);
			}
			await save();
			return json({ [names.deleted]: deleted, [names.undeletable]: blocked });
		}
		return undefined;
	};
};

const notFound = (what: string) =>
	json(
		{
			errorCode: "NOT_FOUND",
			errorName: "Default:NotFound",
			parameters: { what },
		},
		{ status: 404 },
	);

const matchConditionRoutes = registry("matchConditions", {
	put: "putMatchConditionForScope",
	get: "getMatchConditions",
	forScope: "getMatchConditionsForScope",
	all: "getAllMatchConditions",
	update: "updateMatchCondition",
	del: "deleteMatchConditionsByRids",
	delScope: "deleteMatchConditionsForScope",
	list: "matchConditions",
	ridList: "matchConditionRids",
	ridOne: "matchConditionRid",
	item: "matchCondition",
	deleted: "deletedMatchConditions",
	undeletable: "undeletableMatchConditions",
	request: "matchConditionRequest",
	updated: "updatedMatchCondition",
});

const actionRoutes = registry("inferenceActions", {
	put: "putInferenceActionForScope",
	get: "getInferenceActions",
	forScope: "getInferenceActionsForScope",
	all: "getAllInferenceActions",
	update: "updateInferenceAction",
	del: "deleteInferenceActionsByRids",
	delScope: "deleteInferenceActionsForScope",
	list: "inferenceActions",
	ridList: "inferenceActionRids",
	ridOne: "inferenceActionRid",
	item: "inferenceAction",
	deleted: "deletedInferenceActions",
	undeletable: "undeletableInferenceActions",
	request: "inferenceActionRequest",
	updated: "updatedInferenceAction",
});

const datasetsUnder = (root: Rid, out = new Set<Rid>(), depth = 0) => {
	const resource = byRid(root);
	if (!resource || depth > 32) return out;
	if (resource.type === "dataset") out.add(root);
	for (const child of childrenOf(root))
		datasetsUnder(child.rid, out, depth + 1);
	return out;
};

const datasetsOf = (filter: Json | undefined, limit = Number.POSITIVE_INFINITY) => {
	const included = new Set<Rid>();
	const excluded = new Set<Rid>();
	for (const group of filter?.resourceLogicalMatchers ?? []) {
		for (const entry of group) {
			const matcher = entry.resourceMatcher;
			const root =
				matcher?.compassMatcher?.resourceRid ??
				matcher?.compassLocationMatcher?.resourceRid;
			if (!root) continue;
			datasetsUnder(
				root,
				entry.matcherType === "EXCLUDE" ? excluded : included,
			);
		}
	}
	return [...included].filter((id) => !excluded.has(id)).slice(0, limit);
};

const triggerLogicDatasets = (logic: Json | undefined) => {
	if (logic?.type === "scanAllResourcesInFilter") {
		return datasetsOf(logic.scanAllResourcesInFilter?.resourceFilter);
	}
	if (logic?.type === "compareResourceAgainstFilter") {
		const root =
			logic.compareResourceAgainstFilter?.resourceToScan?.resourceRid;
		return root ? [...datasetsUnder(root)] : [];
	}
	return [];
};

const safeRegex = (source: string | undefined, flags = "i") => {
	if (!source) return undefined;
	try {
		return new RegExp(source, flags);
	} catch {
		return undefined;
	}
};

const percentage = (hits: number, total: number) =>
	total === 0 ? 0 : (hits / total) * 100;

const filledValues = (rows: string[][], index: number) =>
	rows.map((row) => row[index] ?? "").filter((value) => value !== "");

const evaluateRegex = (
	fields: { name: string }[],
	columns: string[],
	rows: string[][],
	wire: Json,
): ScanMatch[] => {
	const condition = wire.regexMatchCondition;
	const columnRegex = safeRegex(condition.columnNameRegex);
	const contentRegex = safeRegex(condition.piiRegex);
	const threshold = condition.piiContentThresholdPercentage ?? 0;
	const checkName = Boolean(condition.columnNameRegex);
	const checkContent = Boolean(condition.piiRegex) && condition.piiRegex !== ".*";
	const matches: ScanMatch[] = [];
	for (const field of fields) {
		const nameOk = !checkName || columnRegex?.test(field.name) === true;
		if (!nameOk) continue;
		const index = columns.indexOf(field.name);
		let pct = 100;
		if (checkContent && index >= 0) {
			const filled = filledValues(rows, index);
			const hit = filled.filter((value) => contentRegex?.test(value) === true);
			pct = percentage(hit.length, filled.length);
			if (pct < threshold || hit.length === 0) continue;
		}
		if (!checkName && !checkContent) continue;
		matches.push({
			matchConditionRid: condition.matchConditionRid,
			columnName: field.name,
			percentage: pct,
		});
	}
	return matches;
};

const evaluateOverlap = async (
	fields: { name: string }[],
	columns: string[],
	rows: string[][],
	wire: Json,
	user: CurrentUser,
): Promise<ScanMatch[]> => {
	const condition = wire.overlapMatchCondition;
	const otherRid = condition.piiDatasetRid;
	const otherColumn = condition.piiColumnName;
	if (!otherRid || !otherColumn) return [];
	if (!(await authorize(otherRid, READ, user)).allowed) return [];
	const otherPreview = await previewRows(otherRid, 1000);
	const otherIndex = otherPreview.columns.indexOf(otherColumn);
	if (otherIndex < 0) return [];
	const normalize = (value: string) =>
		condition.isCaseSensitive ? value : value.toLowerCase();
	const otherValues = new Set(
		otherPreview.rows
			.map((row) => row[otherIndex] ?? "")
			.filter((value) => value !== "")
			.map(normalize),
	);
	if (otherValues.size === 0) return [];
	const threshold = condition.piiContentThresholdPercentage ?? 0;
	const matches: ScanMatch[] = [];
	for (const field of fields) {
		const index = columns.indexOf(field.name);
		if (index < 0) continue;
		const filled = filledValues(rows, index);
		const hit = filled.filter((value) => otherValues.has(normalize(value)));
		const pct = percentage(hit.length, filled.length);
		if (pct < threshold || hit.length === 0) continue;
		matches.push({
			matchConditionRid: condition.matchConditionRid,
			columnName: field.name,
			percentage: pct,
		});
	}
	return matches;
};

const parseYesNo = (text: string) => {
	const normalized = text.trim().toLowerCase();
	if (normalized.includes("yes") || normalized.includes("true")) return true;
	if (normalized.includes("no") || normalized.includes("false")) return false;
	return false;
};

const evaluateLlm = async (
	fields: { name: string }[],
	columns: string[],
	rows: string[][],
	wire: Json,
): Promise<ScanMatch[]> => {
	const condition = wire.llmMatchCondition;
	const apiName = condition.model?.palantirModel?.apiName;
	const registeredRid = condition.model?.registeredModel?.rid;
	const model = apiName
		? findModel(apiName)
		: registeredRid
			? findModelByRid(registeredRid)
			: undefined;
	if (!model) return [];
	const matches: ScanMatch[] = [];
	for (const field of fields) {
		const index = columns.indexOf(field.name);
		const columnPrompt = condition.columnNamePrompt as string | undefined;
		const contentPrompt = condition.prompt as string | undefined;
		let nameOk = true;
		let pct = 100;
		if (columnPrompt) {
			const answer = await answerText(
				model,
				`${columnPrompt}\n\nColumn name: ${field.name}\n\nAnswer yes or no.`,
			);
			nameOk = parseYesNo(answer);
		}
		if (!nameOk && condition.satisfyAllChecksFlag) continue;
		if (contentPrompt && index >= 0) {
			const filled = filledValues(rows, index);
			let hits = 0;
			for (const value of filled) {
				const answer = await answerText(
					model,
					`${contentPrompt}\n\nColumn name: ${field.name}\nValue: ${value}\n\nAnswer yes or no.`,
				);
				if (parseYesNo(answer)) hits += 1;
			}
			pct = percentage(hits, filled.length);
		}
		const contentOk = !contentPrompt || pct > 0;
		const ok = condition.satisfyAllChecksFlag
			? nameOk && contentOk
			: nameOk || contentOk;
		if (!ok) continue;
		matches.push({
			matchConditionRid: condition.matchConditionRid,
			columnName: field.name,
			percentage: pct,
		});
	}
	return matches;
};

const evaluate = async (
	datasetRid: Rid,
	conditions: Json[],
	user: CurrentUser,
) => {
	const fields = schemaOf(datasetRid)?.fields ?? [];
	const { columns, rows } = await previewRows(datasetRid, 1000);
	const matches: ScanMatch[] = [];
	for (const wire of conditions) {
		if (wire.type === "regexMatchCondition") {
			matches.push(...evaluateRegex(fields, columns, rows, wire));
			continue;
		}
		if (wire.type === "overlapMatchCondition") {
			matches.push(...(await evaluateOverlap(fields, columns, rows, wire, user)));
			continue;
		}
		if (wire.type === "llmMatchCondition") {
			matches.push(...(await evaluateLlm(fields, columns, rows, wire)));
		}
	}
	return matches;
};

const triggeringUser = async (query: TriggerQuery): Promise<CurrentUser> => {
	const id = query.triggerQueryRecord.triggeringUserId;
	if (id === currentUser().id) return currentUser();
	if (id === fallbackUser.id) return fallbackUser;
	const found = typeof id === "string" ? await getUser(id) : undefined;
	return found ?? { ...fallbackUser, id: String(id), isAdmin: false, roles: [] };
};

const writableDatasets = async (
	datasetRids: string[],
	user: CurrentUser,
	markingIds: string[] = [],
) => {
	const allowed: string[] = [];
	for (const rid of datasetRids) {
		const decision = await authorize(rid, WRITE, user);
		const reapplying =
			decision.reason === "markings" &&
			(decision.missing ?? []).every((id) => markingIds.includes(id));
		if (decision.allowed || reapplying) allowed.push(rid);
	}
	return allowed;
};

const applyMarkings = (datasetRids: string[], markingIds: string[]) => {
	if (markingIds.length === 0) return;
	let changed = false;
	for (const datasetRid of datasetRids) {
		const resource = byRid(datasetRid);
		if (!resource) continue;
		const existing = new Set(resource.markings ?? []);
		for (const id of markingIds) existing.add(id);
		resource.markings = [...existing];
		changed = true;
	}
	if (changed) scheduleFlush();
};

const runActions = async (
	query: TriggerQuery,
	matchedDatasetRids: string[],
	user: CurrentUser,
) => {
	const trigger = query.triggerQueryRecord.triggerQuery ?? {};
	const actions = (trigger.inferenceActionRids ?? [])
		.map((id: string) => state.inferenceActions[id])
		.filter(Boolean)
		.map(wireOf);
	if (actions.length === 0 || matchedDatasetRids.length === 0) return;
	const records: PostScanActionRecord[] = [];
	for (const wire of actions) {
		const type = wire.type as string;
		const body = wire[type] ?? {};
		const writable = await writableDatasets(
			matchedDatasetRids,
			user,
			body.markingIds ?? [],
		);
		if (type === "applyMarkingsAction")
			applyMarkings(writable, body.markingIds ?? []);
		records.push({
			id: rid("post-scan-action-record"),
			inferenceActionRid: body.inferenceActionRid,
			actionType: "INFERENCE_ACTION",
			createdTimeMillis: stamp(),
			createdUserId: user.id,
			processedDatasetRids: [...writable],
			failedDatasetRids: matchedDatasetRids.filter((id) => !writable.includes(id)),
			completedAtMillis: stamp(),
			status: "COMPLETE",
		});
	}
	query.postScanActionRecords = [
		...(query.postScanActionRecords ?? []),
		...records,
	];
};

const running = new Set<string>();
const wasCancelled = (record: ScanRecord) => record.status === "CANCELLED";

const runTrigger = async (triggerQueryRid: string) => {
	const query = state.triggerQueries[triggerQueryRid];
	if (!query || running.has(triggerQueryRid)) return;
	running.add(triggerQueryRid);
	try {
		const trigger = query.triggerQueryRecord.triggerQuery ?? {};
		const user = await triggeringUser(query);
		const datasets = triggerLogicDatasets(trigger.triggerQueryLogic);
		const conditions = (trigger.matchConditionRids ?? [])
			.map((id: string) => state.matchConditions[id])
			.filter(Boolean)
			.map(wireOf);
		const pending = datasets.map((datasetRid) => {
			const record: ScanRecord = {
				datasetScanFsmId: rid("dataset-scan-fsm"),
				triggerQueryRid,
				datasetRid,
				status: "QUEUED",
				startedAtMillis: stamp(),
				matches: [],
			};
			state.records[record.datasetScanFsmId] = record;
			return record;
		});
		query.triggerQueryProgress.triggerQueryDecompositionStatus =
			"ALL_DATASETS_COLLECTED";
		save();
		for (const record of pending) {
			if (query.triggerQueryProgress.cancellingUserId) {
				if (record.status === "QUEUED") record.status = "CANCELLED";
				continue;
			}
			if (record.status !== "QUEUED") continue;
			const { allowed } = await authorize(record.datasetRid, READ, user);
			if (wasCancelled(record)) continue;
			if (!allowed) {
				record.status = "NO_PERMISSION_SKIPPED";
				record.completedAtMillis = stamp();
				continue;
			}
			record.status = "RUNNING";
			record.startedAtMillis = stamp();
			try {
				const matches = await evaluate(record.datasetRid, conditions, user);
				if (wasCancelled(record)) continue;
				record.matches = matches;
				record.status =
					record.matches.length > 0
						? "SUCCEEDED_WITH_MATCHES"
						: "SUCCEEDED_WITHOUT_MATCHES";
			} catch {
				if (wasCancelled(record)) continue;
				record.status = "FAILED";
			}
			record.completedAtMillis = stamp();
		}
		const matchedDatasetRids = [
			...new Set(
				pending
					.filter((record) => record.status === "SUCCEEDED_WITH_MATCHES")
					.map((record) => record.datasetRid),
			),
		];
		if (!query.triggerQueryProgress.cancellingUserId)
			await runActions(query, matchedDatasetRids, user);
		query.triggerQueryProgress.completionTimestampMillis = stamp();
		save();
	} finally {
		running.delete(triggerQueryRid);
	}
};

const startTrigger = (scopeRid: string, trigger: Json) => {
	const triggerQueryRid = rid("trigger-query-id");
	state.triggerQueries[triggerQueryRid] = {
		triggerQueryRid,
		triggerQueryRecord: {
			triggeringUserId: me.id,
			scopeRid,
			triggerQuery: trigger,
			triggeringTimestampMillis: stamp(),
		},
		triggerQueryProgress: {
			triggerQueryDecompositionStatus: "COLLECTING_DATASETS",
		},
	};
	save();
	runTrigger(triggerQueryRid).catch((error) =>
		console.error(`[inference] trigger ${triggerQueryRid} failed: ${error}`),
	);
	return triggerQueryRid;
};

for (const query of Object.values(state.triggerQueries)) {
	if (query.triggerQueryProgress.completionTimestampMillis) continue;
	for (const [id, record] of Object.entries(state.records)) {
		if (record.triggerQueryRid === query.triggerQueryRid)
			delete state.records[id];
	}
	runTrigger(query.triggerQueryRid).catch((error) =>
		console.error(`[inference] trigger ${query.triggerQueryRid} failed: ${error}`),
	);
}

const statsFor = (predicate: (record: ScanRecord) => boolean) => {
	const records = Object.values(state.records).filter(predicate);
	const count = (...statuses: string[]) =>
		records.filter((record) => statuses.includes(record.status)).length;
	return {
		numberOfQueuedScans: count("QUEUED"),
		numberOfActiveScans: count("RUNNING"),
		numberOfFinishedScansWithMatches: count("SUCCEEDED_WITH_MATCHES"),
		numberOfFinishedScansWithoutMatches: count(
			"SUCCEEDED_WITHOUT_MATCHES",
			"NO_NEW_DATA_SKIPPED",
		),
		numberOfFailedScans: count("FAILED"),
		numberOfSkippedScansWithoutPermission: count("NO_PERMISSION_SKIPPED"),
		numberOfUnprocessableSkippedScans: count("UNPROCESSABLE_DATASET_SKIPPED"),
		numberOfCancelledScans: count("CANCELLED"),
	};
};

const recordWire = (record: ScanRecord) => ({
	...record,
	resourceRid: record.datasetRid,
});

const configFromRequest = (body: Json, id: string, previous?: Json) => ({
	configRid: id,
	configScope: body.configScope ?? previous?.configScope,
	metadata: metadataFor(
		body.configName ?? "",
		body.configDescription,
		previous?.metadata,
	),
	isActive: body.isActive ?? false,
	eventTypes: body.eventTypes ?? [],
	inferenceLogicSpecs: body.inferenceLogicSpecs ?? [],
	resourceLogicalMatchers: body.resourceLogicalMatchers ?? [],
	scanParameters: body.scanParameters ?? {},
	scanSchedule: body.scanSchedule ?? {
		type: "manualSchedule",
		manualSchedule: {},
	},
});

const triggerForConfig = (config: Json) => {
	return {
		triggerQueryLogic: {
			type: "scanAllResourcesInFilter",
			scanAllResourcesInFilter: {
				branchToScan: "master",
				resourceFilter: {
					includedResourceTypes: config.eventTypes ?? [],
					resourceLogicalMatchers: config.resourceLogicalMatchers,
				},
			},
		},
		matchConditionRids: config.inferenceLogicSpecs.flatMap(
			(s: Json) => s.matchConditions ?? [],
		),
		inferenceActionRids: config.inferenceLogicSpecs.flatMap(
			(s: Json) => s.inferenceActions ?? [],
		),
		scanParameters: config.scanParameters,
		autoInferenceConfigRid: config.configRid,
	};
};

const mayManage = async (scopeRid: string | undefined, ownerId: string | undefined) => {
	const user = currentUser();
	if (user.isAdmin || ownerId === user.id) return true;
	return !!scopeRid && !!governedRid(scopeRid) && (await authorize(scopeRid, WRITE)).allowed;
};
const mayManageConfig = (config: Json) =>
	mayManage(config.configScope?.scopingEntityRid, config.metadata?.creationUserId);
const mayCancel = (id: string) => {
	const { scopeRid, triggeringUserId } = state.triggerQueries[id].triggerQueryRecord;
	return mayManage(scopeRid, triggeringUserId);
};

const mayRead = async (scopeRid: string | undefined, ownerId: string | undefined) => {
	const user = currentUser();
	if (ownerId === user.id) return true;
	if (scopeRid && governedRid(scopeRid)) return (await authorize(scopeRid, READ)).allowed;
	return user.isAdmin && actsForOrganization(scopeRid ?? "");
};
const mayReadQuery = ({ triggerQueryRecord: { scopeRid, triggeringUserId } }: TriggerQuery) => mayRead(scopeRid, triggeringUserId);
const mayReadConfig = (config: Json) => mayRead(config.configScope?.scopingEntityRid, config.metadata?.creationUserId);
const readableConfigs = async (configs: Json[]) => {
	const decisions = await Promise.all(configs.map(mayReadConfig));
	return configs.filter((_config, index) => decisions[index]);
};
const mayReadScan = async (rid: string) => {
	const config = state.configs[rid];
	if (config) return mayReadConfig(config);
	const query = state.triggerQueries[rid];
	return !!query && mayReadQuery(query);
};
const readableQueries = async (queries: TriggerQuery[]) => {
	const decisions = await Promise.all(queries.map(mayReadQuery));
	return queries.filter((_query, index) => decisions[index]);
};
const readableRecords = async <T extends Pick<ScanRecord, "datasetRid" | "triggerQueryRid">>(records: T[]) => {
	const readable = await readabilityFor();
	const decisions = await Promise.all(
		records.map((record) => {
			if (governedRid(record.datasetRid)) return readable(record.datasetRid);
			const query = state.triggerQueries[record.triggerQueryRid];
			return !!query && mayReadQuery(query);
		}),
	);
	return records.filter((_record, index) => decisions[index]);
};

const selectorId = (selector: Json | undefined) => selector?.[selector.type];

const assertConfigAccess = async (config: Json | undefined, operation: string) => {
	const scopeRid = config?.configScope?.scopingEntityRid;
	if (typeof scopeRid === "string") await assertAccess(scopeRid, operation);
};

const eventListener = async (ctx: Ctx, path: string) => {
	const { method } = ctx;
	if (path === "/isEventListenerEnabled")
		return json(Object.values(state.configs).some((config) => config.isActive));
	if (path === "/autoInferenceConfig") {
		if (method === "GET") {
			const id = ctx.url.searchParams.get("configRid") ?? "";
			const persisted = await kvGet<State>(namespace, "state");
			const config = persisted?.configs[id];
			if (!config) return notFound("config");
			await assertConfigAccess(config, READ);
			return (await mayReadConfig(config)) ? json(config) : permissionDenied(undefined, { configRid: id });
		}
		if (method === "DELETE") {
			const id = ctx.url.searchParams.get("autoInferenceConfigRid") ?? "";
			await assertConfigAccess(state.configs[id], WRITE);
			if (!state.configs[id]) return notFound("config");
			if (!(await mayManageConfig(state.configs[id]))) return permissionDenied(undefined, { configRid: id });
			delete state.configs[id];
			await save();
			return json({});
		}
		const body = (await ctx.body()) as Json;
		if (method === "POST") {
			assertScopeMember(body.configScope?.scopingEntityRid);
			const id = rid("auto-inference-config");
			state.configs[id] = configFromRequest(body, id);
			await save();
			return json(id);
		}
		if (method === "PUT") {
			const previous = state.configs[body.configRid];
			if (!previous) return notFound("config");
			await assertConfigAccess(previous, WRITE);
			if (!(await mayManageConfig(previous))) return permissionDenied(undefined, { configRid: body.configRid });
			if (!same(body.configScope ?? previous.configScope, previous.configScope)) assertScopeMember(body.configScope?.scopingEntityRid);
			state.configs[body.configRid] = configFromRequest(
				body,
				body.configRid,
				previous,
			);
			await save();
			return json({});
		}
	}
	if (path === "/autoInferenceConfigsByScope") {
		const body = (await ctx.body()) as Json;
		return json(
			await readableConfigs(Object.values(state.configs).filter((config) =>
				same(body, config.configScope),
			)),
		);
	}
	if (path === "/deleteAutoInferenceConfigsForScope") {
		const body = (await ctx.body()) as Json;
		await assertConfigAccess({ configScope: body.scope ?? body }, WRITE);
		const scoped = Object.entries(state.configs).filter(([, config]) => same(body.scope ?? body, config.configScope));
		for (const [configRid, config] of scoped)
			if (!(await mayManageConfig(config))) return permissionDenied(undefined, { configRid });
		for (const [id] of scoped) delete state.configs[id];
		await save();
		return json({});
	}
	if (path === "/getApplicableAutoInferenceConfigsForResource") {
		const resourceRid = ctx.url.searchParams.get("resourceRid") ?? "";
		return json(
			await readableConfigs(Object.values(state.configs).filter(
				(config) =>
					config.isActive &&
					triggerLogicDatasets(triggerForConfig(config).triggerQueryLogic).includes(
						resourceRid,
					),
			)),
		);
	}
	if (path === "/triggerQuery") {
		const body = (await ctx.body()) as Json;
		const config = state.configs[body.configRid];
		if (!config) return notFound("config");
		await assertConfigAccess(config, WRITE);
		if (!(await mayManageConfig(config))) return permissionDenied(undefined, { configRid: body.configRid });
		const {
			autoInferenceConfigRid: _config,
			specCount: _count,
			...trigger
		} = triggerForConfig(config);
		return json(startTrigger(config.configScope.scopingEntityRid, trigger));
	}
	return undefined;
};

const queryRidsOf = (selector: Json | undefined) => {
	const id = selectorId(selector);
	if (selector?.type === "triggerQueryRid" || selector?.type === "triggerQuery")
		return state.triggerQueries[id] ? [id] : [];
	if (selector?.type === "datasetScanFsmId") {
		const owner = state.records[id]?.triggerQueryRid;
		return owner ? [owner] : [];
	}
	if (selector?.type === "autoInferenceConfigRid") {
		return Object.values(state.triggerQueries)
			.filter(
				(query) =>
					query.triggerQueryRecord.triggerQuery?.autoInferenceConfigRid === id,
			)
			.map((query) => query.triggerQueryRid);
	}
	return [];
};

const pendingScan = (record: ScanRecord) => record.status === "QUEUED" || record.status === "RUNNING";
const cancellableQueries = (selector: Json | undefined) => {
	if (selector?.type === "datasetScanFsmId") {
		const record = state.records[selectorId(selector)];
		if (!record || !pendingScan(record)) return [];
	}
	return queryRidsOf(selector).filter((id) => !state.triggerQueries[id].triggerQueryProgress.completionTimestampMillis);
};

const assertQueryAccess = async (operation: string, triggerQueryRid: string, ...rids: string[]) => {
	const scopeRid = state.triggerQueries[triggerQueryRid]?.triggerQueryRecord.scopeRid;
	for (const id of [triggerQueryRid, scopeRid, ...rids])
		if (id) await assertAccess(id, operation);
	if (!(await mayReadScan(triggerQueryRid)))
		throw new AccessDeniedError({ allowed: false, resource: triggerQueryRid, operation, reason: "role" });
};

const runService = async (ctx: Ctx, path: string) => {
	const body = (await ctx.body()) as Json;
	if (path === "/getTriggerQueries") {
		const selector = body.triggerQuerySelector;
		const scope = selector?.byScope;
		const scoped = Object.values(state.triggerQueries).filter(
			(query) => !scope || query.triggerQueryRecord.scopeRid === scope,
		);
		const all = (await readableQueries(scoped)).sort(
			(a, b) =>
				b.triggerQueryRecord.triggeringTimestampMillis -
				a.triggerQueryRecord.triggeringTimestampMillis,
		);
		const size = body.maxPageSize ?? 10;
		const offset = Number(body.pageToken ?? 0) || 0;
		const page = all.slice(offset, offset + size);
		return json({
			triggerQueries: page,
			pageToken: offset + size < all.length ? String(offset + size) : null,
		});
	}
	if (path === "/getTriggerQueryProgresses") {
		const requested = (body.triggerQueryRids ?? [])
			.map((id: string) => state.triggerQueries[id])
			.filter(Boolean);
		return json({
			triggerQueryProgresses: (await readableQueries(requested)).map((query) => ({
				triggerQueryRid: query.triggerQueryRid,
				triggerQueryProgress: query.triggerQueryProgress,
			})),
		});
	}
	if (path === "/getScanQueueStatistics") {
		const scanQueueStatistics = await Promise.all(
			(body.scanQueueIds ?? []).map(async (scanQueueId: Json) => {
				const id = selectorId(scanQueueId);
				const queued = Object.values(state.triggerQueries).filter(({ triggerQueryRid, triggerQueryRecord }) =>
					(scanQueueId.type === "triggerQuery" ? triggerQueryRid : triggerQueryRecord.triggerQuery?.autoInferenceConfigRid) === id,
				);
				const queries = await readableQueries(queued);
				const ids = new Set(queries.map((query) => query.triggerQueryRid));
				return { scanQueueId, scanQueueStatistics: statsFor((record) => ids.has(record.triggerQueryRid)) };
			}),
		);
		return json({ scanQueueStatistics });
	}
	if (path === "/canCancelInferenceScans") {
		const cancelPossible: Json[] = [];
		for (const selector of body.cancellationSelectors ?? [])
			for (const id of cancellableQueries(selector))
				if (await mayCancel(id)) {
					cancelPossible.push(selector);
					break;
				}
		return json({ cancelPossible });
	}
	if (path === "/cancelInferenceScans") {
		const selector = body.cancellationSelector;
		const targets = cancellableQueries(selector);
		for (const id of targets) if (!(await mayCancel(id))) return permissionDenied(undefined, { triggerQueryRid: id });
		if (selector?.type === "datasetScanFsmId") {
			const record = state.records[selectorId(selector)];
			if (!record || !pendingScan(record)) return json({ cancelRequested: [] });
			record.status = "CANCELLED";
			record.completedAtMillis = stamp();
		} else for (const id of targets) state.triggerQueries[id].triggerQueryProgress.cancellingUserId = me.id;
		await save();
		return json({ cancelRequested: targets.length > 0 ? [selector] : [] });
	}
	if (path === "/getDatasetScanRecords") {
		const ids: string[] = body.datasetScanFsmIds ?? [];
		const records = Object.values(state.records).filter((record) =>
			ids.length > 0 ? ids.includes(record.datasetScanFsmId) : true,
		);
		return json({ datasetScanRecords: (await readableRecords(records)).map(recordWire) });
	}
	if (path === "/getScanHistory") {
		const records = Object.values(state.records)
			.filter(
				(record) => !body.datasetRid || record.datasetRid === body.datasetRid,
			)
			.sort((a, b) => b.startedAtMillis - a.startedAtMillis);
		return json({ records: (await readableRecords(records)).map(recordWire), pageToken: null });
	}
	if (path === "/reScanResource") {
		const record =
			state.records[body.reScanResourceSelector?.byDatasetScanRecordId];
		const origin = record && state.triggerQueries[record.triggerQueryRid];
		if (!origin) return notFound("scan record");
		await assertQueryAccess(READ, record.triggerQueryRid, record.datasetRid);
		const trigger = {
			...origin.triggerQueryRecord.triggerQuery,
			triggerQueryLogic: {
				type: "compareResourceAgainstFilter",
				compareResourceAgainstFilter: {
					resourceToScan: { resourceRid: record.datasetRid },
				},
			},
		};
		startTrigger(origin.triggerQueryRecord.scopeRid, trigger);
		return json({});
	}
	if (path === "/runPostScanAction") {
		const selector = body.runPostScanActionsSelector ?? body.runPostScanActionSelector;
		if (body.actionsToReverse?.length) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
		const queries = queryRidsOf(selector);
		if (queries.length === 0) return notFound("trigger query");
		for (const id of queries) await assertQueryAccess(READ, id);
		if ((body.actionsToPerform ?? []).some((id: string) => state.inferenceActions[id]?.type !== "applyMarkingsAction"))
			return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
		const results: PostScanActionRecord[] = [];
		for (const id of queries) {
			const query = state.triggerQueries[id];
			const start = results.length;
			const records = Object.values(state.records).filter((record) =>
				record.triggerQueryRid === id &&
				(body.datasetScanFsmIds?.length ? body.datasetScanFsmIds.includes(record.datasetScanFsmId) : true) &&
				record.status === "SUCCEEDED_WITH_MATCHES",
			);
			const matched = [...new Set(records.map((record) => record.datasetRid))];
			for (const actionRid of body.actionsToPerform ?? []) {
				const action = state.inferenceActions[actionRid];
				if (action?.type !== "applyMarkingsAction") continue;
				const markingIds = action.applyMarkingsAction.markingIds ?? [];
				const datasetRids = await writableDatasets(matched, currentUser(), markingIds);
				if (datasetRids.length === 0) continue;
				applyMarkings(datasetRids, markingIds);
				const record: PostScanActionRecord = {
					id: rid("post-scan-action-record"), inferenceActionRid: actionRid,
					actionType: "INFERENCE_ACTION", createdTimeMillis: stamp(),
					createdUserId: me.id, processedDatasetRids: datasetRids,
					failedDatasetRids: matched.filter((id) => !datasetRids.includes(id)), completedAtMillis: stamp(), status: "COMPLETE",
				};
				results.push(record);
			}
			query.postScanActionRecords = [...(query.postScanActionRecords ?? []), ...results.slice(start)];
		}
		await save();
		return json({ postScanActionProgress: results });
	}
	if (path === "/getPostScanActionProgress") {
		const ids = new Set<string>(body.postScanActionRecordIds ?? body.postScanActionRids ?? (body.postScanActionRecordId ? [body.postScanActionRecordId] : []));
		const queries = Object.values(state.triggerQueries).filter((query) => query.postScanActionRecords?.some(({ id }) => ids.has(id)));
		const records = (await readableQueries(queries)).flatMap((query) => query.postScanActionRecords ?? []);
		return json({ postScanActionProgress: records.filter((record) => ids.has(record.id)) });
	}
	if (path === "/getPostScanActionProgressesByScanQueueId") {
		const persisted = await kvGet<State>(namespace, "state");
		const postScanActionProgresses = await Promise.all((body.scanQueueIds ?? []).map(async (scanQueueId: Json) => {
			const queries = await readableQueries(queryRidsOf(scanQueueId).map((id) => state.triggerQueries[id]));
			return { scanQueueId, postScanActionProgress: queries.flatMap(({ triggerQueryRid }) => persisted?.triggerQueries[triggerQueryRid]?.postScanActionRecords ?? []) };
		}));
		return json({ postScanActionProgresses });
	}
	if (path === "/registerOutputProcessingStart") {
		const runRid = ctx.url.searchParams.get("runRid");
		const outputRid = ctx.url.searchParams.get("outputRid");
		const query = Object.values(state.triggerQueries).find(item => item.postScanActionRecords?.some(({ id }) => id === runRid));
		const record = query?.postScanActionRecords?.find(item => item.id === runRid);
		if (!query || !record || !outputRid) return notFound("post scan action");
		await assertQueryAccess(record.createdUserId === me.id ? READ : WRITE, query.triggerQueryRid);
		record.outputRid = outputRid;
		await save();
		return json({});
	}
	return undefined;
};

const proposal = async (ctx: Ctx) => {
	const body = (await ctx.body()) as Json;
	const input = body.proposalUserInput;
	if (input?.type !== "proposeMatchCondition" || typeof input.proposeMatchCondition !== "string" || !input.proposeMatchCondition.trim())
		return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
	const model = body.modelRid ? findModelByRid(body.modelRid) : catalog().find(entry => entry.provider.id);
	if (!model) return json({ output: { type: "proposalFailure", proposalFailure: "no configured language model is available" } });
	try {
		const text = await answerText(model, `Generate a JavaScript regular expression for this sensitive data condition: ${input.proposeMatchCondition}. Return only JSON with proposedRegex (string without slash delimiters) and matchingExamples (array of strings).`);
		const start = text.indexOf("{");
		const end = text.lastIndexOf("}");
		const output = JSON.parse(text.slice(start, end + 1));
		if (typeof output.proposedRegex !== "string" || !Array.isArray(output.matchingExamples) || !output.matchingExamples.every((value: unknown) => typeof value === "string")) throw new Error("invalid proposal");
		const regex = new RegExp(output.proposedRegex);
		return json({ output: { type: "proposeMatchCondition", proposeMatchCondition: {
			proposedRegex: output.proposedRegex,
			matchingExamples: output.matchingExamples.filter((value: string) => regex.test(value)),
		} } });
	} catch (cause) {
		return json({ output: { type: "proposalFailure", proposalFailure: String((cause as Error).message) } });
	}
};

const dispatch = async (ctx: Ctx, path: string) => {
	const body = (await ctx.body()) as Json;
	if (path === "/countNumDatasetsToScan") {
		const readable = await readabilityFor();
		const total = datasetsOf(body.resourceFilter)
			.filter((id) => readable(id))
			.slice(0, body.limit ?? Number.POSITIVE_INFINITY).length;
		return json({ count: total });
	}
	if (path === "/runInferrerV8") {
		const { triggerQuery, scopeRid } = body;
		if (!triggerQuery || typeof triggerQuery !== "object")
			return json(
				{
					errorCode: "INVALID_ARGUMENT",
					errorName: "Inference:MissingTriggerQuery",
					errorInstanceId: crypto.randomUUID(),
					parameters: {},
				},
				{ status: 400 },
			);
		assertScopeMember(scopeRid);
		const triggerQueryRid = startTrigger(scopeRid, triggerQuery);
		return json({ triggerQueryRid });
	}
	return undefined;
};

const filterRidsOf = (trigger: Json) => {
	const included: string[] = [];
	const excluded: string[] = [];
	const logic = trigger?.triggerQueryLogic;
	const filter =
		logic?.type === "scanAllResourcesInFilter"
			? logic.scanAllResourcesInFilter?.resourceFilter
			: undefined;
	for (const group of filter?.resourceLogicalMatchers ?? []) {
		for (const entry of group) {
			const matcher = entry.resourceMatcher;
			const root =
				matcher?.compassMatcher?.resourceRid ??
				matcher?.compassLocationMatcher?.resourceRid;
			if (!root) continue;
			(entry.matcherType === "EXCLUDE" ? excluded : included).push(root);
		}
	}
	if (
		logic?.type === "compareResourceAgainstFilter" &&
		logic.compareResourceAgainstFilter?.resourceToScan?.resourceRid
	)
		included.push(logic.compareResourceAgainstFilter.resourceToScan.resourceRid);
	return { included, excluded };
};

type ScanSummary = {
	active: number;
	cancelled: number;
	completedWithMatches: number;
	completedWithoutMatches: number;
	skippedLackingPermission: number;
	skippedUnprocessableDataset: number;
	queued: number;
	failed: number;
	skippedNoNewData: number;
};

export type InferenceScanRecordData = {
	resourceScanId: string;
	datasetRid: string;
	startedAtMillis: number;
	completedAtMillis?: number;
	status: string;
	columnMatches: { columnName: string; matchConditionRid: string }[];
};

export type InferenceScanData = {
	triggerQueryRid: string;
	scopeRid: string;
	createdUserId: string;
	createdTimeMillis: number;
	includedResourceRids: string[];
	excludedResourceRids: string[];
	scannedResourceTypes: string[];
	matchConditions: Json[];
	inferenceActions: Json[];
	decompositionStatus: string;
	totalNumberOfDatasets: number;
	completionTimestampMillis?: number;
	cancellingUserId?: string;
	summary: ScanSummary;
	records: InferenceScanRecordData[];
	postScanActionRecords: PostScanActionRecord[];
};

export const inferenceScanData = (
	triggerQueryRid: string,
): InferenceScanData | undefined => {
	const query = state.triggerQueries[triggerQueryRid];
	if (!query) return undefined;
	const record = query.triggerQueryRecord;
	const trigger = record.triggerQuery ?? {};
	const { included, excluded } = filterRidsOf(trigger);
	const conditions = (trigger.matchConditionRids ?? [])
		.map((id: string) => state.matchConditions[id])
		.filter(Boolean)
		.map(wireOf);
	const actions = (trigger.inferenceActionRids ?? [])
		.map((id: string) => state.inferenceActions[id])
		.filter(Boolean)
		.map(wireOf);
	const scanRecords = Object.values(state.records).filter(
		(item) => item.triggerQueryRid === triggerQueryRid,
	);
	const totalNumberOfDatasets = scanRecords.length;
	const count = (...statuses: string[]) =>
		scanRecords.filter((item) => statuses.includes(item.status)).length;
	const summary: ScanSummary = {
		active: count("RUNNING"),
		cancelled: count("CANCELLED"),
		completedWithMatches: count("SUCCEEDED_WITH_MATCHES"),
		completedWithoutMatches: count("SUCCEEDED_WITHOUT_MATCHES"),
		skippedLackingPermission: count("NO_PERMISSION_SKIPPED"),
		skippedUnprocessableDataset: count("UNPROCESSABLE_DATASET_SKIPPED"),
		queued: count("QUEUED"),
		failed: count("FAILED"),
		skippedNoNewData: count("NO_NEW_DATA_SKIPPED"),
	};
	return {
		triggerQueryRid,
		scopeRid: record.scopeRid,
		createdUserId: record.triggeringUserId ?? me.id,
		createdTimeMillis: record.triggeringTimestampMillis ?? stamp(),
		includedResourceRids: included,
		excludedResourceRids: excluded,
		scannedResourceTypes: trigger.scanParameters?.scannedResourceTypes ?? [],
		matchConditions: conditions,
		inferenceActions: actions,
		decompositionStatus:
			query.triggerQueryProgress.triggerQueryDecompositionStatus,
		totalNumberOfDatasets,
		completionTimestampMillis:
			query.triggerQueryProgress.completionTimestampMillis,
		cancellingUserId: query.triggerQueryProgress.cancellingUserId,
		summary,
		records: scanRecords.map((item) => ({
			resourceScanId: item.datasetScanFsmId,
			datasetRid: item.datasetRid,
			startedAtMillis: item.startedAtMillis,
			completedAtMillis: item.completedAtMillis,
			status: item.status,
			columnMatches: item.matches.map((match) => ({
				columnName: match.columnName,
				matchConditionRid: match.matchConditionRid,
			})),
		})),
		postScanActionRecords: query.postScanActionRecords ?? [],
	};
};

const attribution = (millis?: number, userId?: string) => ({
	__typename: "Attribution",
	time: new Date(millis ?? 0).toISOString(),
	user: userId ? { __typename: "User", id: userId } : null,
});

const ridOnly = (rid?: string | null) =>
	rid ? { rid, _id: rid, __typename: "ResourceMetadata" } : null;

const markingView = (id: string) => ({
	__typename: "Marking",
	id,
	_id: id,
	name: id,
	deprecated: false,
	description: null,
	permissions: { canDeclassify: true, canUse: true, isMember: true },
});

const summaryFor = (records: ScanRecord[]) => ({
	__typename: "InferenceScanSummary",
	active: records.filter((record) => record.status === "RUNNING").length,
	cancelled: records.filter((record) => record.status === "CANCELLED").length,
	completedWithMatches: records.filter(
		(record) => record.status === "SUCCEEDED_WITH_MATCHES",
	).length,
	completedWithoutMatches: records.filter(
		(record) =>
			record.status === "SUCCEEDED_WITHOUT_MATCHES" ||
			record.status === "NO_NEW_DATA_SKIPPED",
	).length,
	queued: records.filter((record) => record.status === "QUEUED").length,
	failed: records.filter((record) => record.status === "FAILED").length,
	skippedLackingPermission: records.filter(
		(record) => record.status === "NO_PERMISSION_SKIPPED",
	).length,
	skippedUnprocessableDataset: records.filter(
		(record) => record.status === "UNPROCESSABLE_DATASET_SKIPPED",
	).length,
	skippedNoNewData: records.filter(
		(record) => record.status === "NO_NEW_DATA_SKIPPED",
	).length,
});

const filterView = (resourceLogicalMatchers: Json[] = [], scanned: string[] = []) => {
	const includedResources: string[] = [];
	const excludedResources: string[] = [];
	const includedMarkings: string[] = [];
	const excludedMarkings: string[] = [];
	for (const group of resourceLogicalMatchers) {
		for (const entry of group ?? []) {
			const type = entry.matcherType === "EXCLUDE" ? "exclude" : "include";
			const matcher = entry.resourceMatcher;
			const resourceRid =
				matcher?.compassMatcher?.resourceRid ??
				matcher?.compassLocationMatcher?.resourceRid;
			const markingId = matcher?.markingMatcher?.markingId;
			if (resourceRid)
				(type === "include" ? includedResources : excludedResources).push(
					resourceRid,
				);
			if (markingId)
				(type === "include" ? includedMarkings : excludedMarkings).push(markingId);
		}
	}
	return {
		__typename: "InferenceResourceFilter",
		includedResources: includedResources.map((rid) => ridOnly(rid)).filter(Boolean),
		excludedResources: excludedResources.map((rid) => ridOnly(rid)).filter(Boolean),
		includedMarkings: includedMarkings.map(markingView),
		excludedMarkings: excludedMarkings.map(markingView),
		scanStrategy:
			scanned.length === 0
				? { __typename: "InferenceScanStrategy_AllResources" }
				: {
					__typename: "InferenceScanStrategy_SourceResources",
					resourceTypes: scanned,
				},
		scannedResourceTypes: scanned,
	};
};

const modelView = (modelWire: Json | undefined) => {
	const palantir = modelWire?.palantirModel;
	if (palantir)
		return {
			__typename: "LanguageModel",
			rid: palantir.rid,
			originInfo: {
				__typename: "PalantirProvidedLanguageModelV4Info",
				apiName: palantir.apiName,
			},
		};
	const registered = modelWire?.registeredModel;
	if (!registered) return null;
	return {
		__typename: "LanguageModel",
		rid: registered.rid,
		originInfo: null,
	};
};

const matchConditionView = (wire: Json) => {
	const common = {
		rid: wire[wire.type]?.matchConditionRid,
		name: wire[wire.type]?.metadata?.inferenceResourceName ?? "",
		description: wire[wire.type]?.metadata?.description ?? "",
		created: attribution(
			wire[wire.type]?.metadata?.creationTimestampMillis,
			wire[wire.type]?.metadata?.creationUserId,
		),
		lastModified: attribution(
			wire[wire.type]?.metadata?.lastEditTimestampMillis,
			wire[wire.type]?.metadata?.lastEditUserId,
		),
		lastModifiedSemantically: attribution(
			wire[wire.type]?.metadata?.lastSemanticEditTimestampMillis,
			wire[wire.type]?.metadata?.lastSemanticEditUserId,
		),
		defaultMatchConditionMetadata: null,
		_id: wire[wire.type]?.matchConditionRid,
	};
	if (wire.type === "regexMatchCondition")
		return {
			__typename: "InferenceMatchCondition_RegularExpression",
			...common,
			columnNameRegularExpression: wire.regexMatchCondition.columnNameRegex,
			contentRegularExpression: wire.regexMatchCondition.piiRegex,
			contentThresholdPercentage:
				wire.regexMatchCondition.piiContentThresholdPercentage,
			publicName: wire.regexMatchCondition.piiType,
			isConjunctive: wire.regexMatchCondition.satisfyAllChecksFlag,
		};
	if (wire.type === "overlapMatchCondition")
		return {
			__typename: "InferenceMatchCondition_Overlap",
			...common,
			dataset: ridOnly(wire.overlapMatchCondition.piiDatasetRid),
			columnName: wire.overlapMatchCondition.piiColumnName,
		};
	if (wire.type === "llmMatchCondition")
		return {
			__typename: "InferenceMatchCondition_Llm",
			...common,
			contentPrompt: wire.llmMatchCondition.prompt ?? null,
			columnNamePrompt: wire.llmMatchCondition.columnNamePrompt ?? null,
			isConjunctive: wire.llmMatchCondition.satisfyAllChecksFlag,
			model: modelView(wire.llmMatchCondition.model),
		};
	return { __typename: "InferenceMatchCondition", ...common };
};

const actionView = (wire: Json) => {
	const common = {
		rid: wire[wire.type]?.inferenceActionRid,
		name: wire[wire.type]?.metadata?.inferenceResourceName ?? "",
		description: wire[wire.type]?.metadata?.description ?? "",
		created: attribution(
			wire[wire.type]?.metadata?.creationTimestampMillis,
			wire[wire.type]?.metadata?.creationUserId,
		),
		lastModified: attribution(
			wire[wire.type]?.metadata?.lastEditTimestampMillis,
			wire[wire.type]?.metadata?.lastEditUserId,
		),
		lastModifiedSemantically: attribution(
			wire[wire.type]?.metadata?.lastSemanticEditTimestampMillis,
			wire[wire.type]?.metadata?.lastSemanticEditUserId,
		),
		_id: wire[wire.type]?.inferenceActionRid,
	};
	if (wire.type === "createIssuesAction")
		return {
			__typename: "InferenceAction_CreateIssuesAction",
			...common,
			assignees: (wire.createIssuesAction.assigneeIds ?? []).map((id: string) => ({
				__typename: "User",
				id,
				_id: id,
			})),
			issueSeverity: wire.createIssuesAction.severity ?? "MEDIUM",
			issueText: wire.createIssuesAction.issueText ?? "",
			issueTag: ridOnly(wire.createIssuesAction.issueTagRid),
			doNotCreateIssueIf: wire.createIssuesAction.dontCreateIssueIf ?? null,
			shouldNotifyDataOwner:
				wire.createIssuesAction.shouldNotifyDataOwner ?? false,
		};
	if (wire.type === "applyMarkingsAction")
		return {
			__typename: "InferenceAction_ApplyMarkingsAction",
			...common,
			markings: (wire.applyMarkingsAction.markingIds ?? []).map(markingView),
			shouldReApplyMarkings:
				wire.applyMarkingsAction.shouldReApplyMarkings ?? false,
		};
	if (wire.type === "cipherMatchesAction")
		return {
			__typename: "InferenceAction_ObfuscateMatchesAction",
			...common,
			cipherLicense: ridOnly(wire.cipherMatchesAction.cipherLicenseRid),
			obfuscationMode: wire.cipherMatchesAction.obfuscationMode,
			outputDatasetSpec:
				wire.cipherMatchesAction.outputDatasetSpec?.type === "customOutputFolder"
					? {
						__typename: "InferenceOutputDatasetSpec_CustomOutputFolder",
						folder: ridOnly(
							wire.cipherMatchesAction.outputDatasetSpec.customOutputFolder
								?.folderRid,
						),
					}
					: wire.cipherMatchesAction.outputDatasetSpec?.type === "modification"
						? { __typename: "InferenceOutputDatasetSpec_Modification" }
						: { __typename: "InferenceOutputDatasetSpec_SameParentFolder" },
		};
	if (wire.type === "deleteMatchingRowsAction")
		return { __typename: "InferenceAction_DeleteMatchingRowsAction", ...common };
	return { __typename: "InferenceAction", ...common };
};

export const inferenceScanView = (rid: string) => {
	const config = state.configs[rid];
	if (config) {
		const actions = config.inferenceLogicSpecs.flatMap((spec: Json) =>
			(spec.inferenceActions ?? [])
				.map((id: string) => state.inferenceActions[id])
				.filter(Boolean)
				.map(wireOf),
		);
		const conditions = config.inferenceLogicSpecs.flatMap((spec: Json) =>
			(spec.matchConditions ?? [])
				.map((id: string) => state.matchConditions[id])
				.filter(Boolean)
				.map(wireOf),
		);
		const forced = Object.values(state.triggerQueries)
			.filter(
				(query) => query.triggerQueryRecord.triggerQuery?.autoInferenceConfigRid === rid,
			)
			.sort(
				(a, b) =>
					a.triggerQueryRecord.triggeringTimestampMillis -
					b.triggerQueryRecord.triggeringTimestampMillis,
			)
			.map((query) => ({
				__typename: "InferenceForcedScan",
				status: {
					totalNumberOfDatasets: Object.values(state.records).filter(
						(record) => record.triggerQueryRid === query.triggerQueryRid,
					).length,
					isFolderDecompositionComplete:
						query.triggerQueryProgress.triggerQueryDecompositionStatus ===
						"ALL_DATASETS_COLLECTED",
				},
				_id: query.triggerQueryRid,
			}));
		return {
			__typename: "InferenceScan_Recurring",
			rid: config.configRid,
			scope: ridOnly(config.configScope?.scopingEntityRid),
			filter: filterView(
				config.resourceLogicalMatchers,
				config.eventTypes ?? [],
			),
			created: attribution(
				config.metadata?.creationTimestampMillis,
				config.metadata?.creationUserId,
			),
			lastModified: attribution(
				config.metadata?.lastEditTimestampMillis,
				config.metadata?.lastEditUserId,
			),
			summary: summaryFor(
				Object.values(state.records).filter((record) =>
					Object.values(state.triggerQueries).some(
						(query) =>
							query.triggerQueryRid === record.triggerQueryRid &&
							query.triggerQueryRecord.triggerQuery?.autoInferenceConfigRid === rid,
					),
				),
			),
			matchConditions: conditions.map(matchConditionView),
			inferenceActions: actions.map(actionView),
			forcedScans: forced,
			active: config.isActive ?? false,
			activeConfig: config.isActive ?? false,
			title: config.metadata?.inferenceResourceName ?? "",
			description: config.metadata?.description ?? "",
			postScanActionRecords: [],
			rowSelectionStrategy:
				config.scanParameters?.subsetScanConfig?.type === "maxScannedRowsCount"
					? {
						__typename: "InferenceRowSelectionStrategy_RandomSample",
						sampleSize:
							config.scanParameters?.subsetScanConfig?.maxScannedRowsCount ?? 0,
					}
					: { __typename: "InferenceRowSelectionStrategy_All" },
			scanSchedule:
				config.scanSchedule?.type === "intervalSchedule"
					? {
						__typename: "InferenceScanSchedule_Interval",
						cronExpression: config.scanSchedule.intervalSchedule?.cronExpression,
						timeZone: config.scanSchedule.intervalSchedule?.timeZone,
					}
					: config.scanSchedule?.type === "changeBasedSchedule"
						? { __typename: "InferenceScanSchedule_ChangeBased" }
						: { __typename: "InferenceScanSchedule_Manual" },
			_id: config.configRid,
		};
	}
	const query = state.triggerQueries[rid];
	if (!query) return null;
	const trigger = query.triggerQueryRecord.triggerQuery ?? {};
	const records = Object.values(state.records).filter(
		(record) => record.triggerQueryRid === rid,
	);
	const actions = (trigger.inferenceActionRids ?? [])
		.map((id: string) => state.inferenceActions[id])
		.filter(Boolean)
		.map(wireOf)
		.map(actionView);
	const conditions = (trigger.matchConditionRids ?? [])
		.map((id: string) => state.matchConditions[id])
		.filter(Boolean)
		.map(wireOf)
		.map(matchConditionView);
	const cancelUserId = query.triggerQueryProgress.cancellingUserId;
	const finishedAt = query.triggerQueryProgress.completionTimestampMillis;
	const status = !finishedAt
		? cancelUserId
			? {
					__typename: "InferenceOneTimeScanStatus_Cancelling",
					totalNumberOfDatasets: records.length,
					isFolderDecompositionComplete:
						query.triggerQueryProgress.triggerQueryDecompositionStatus ===
						"ALL_DATASETS_COLLECTED",
					cancelledBy: { __typename: "User", id: cancelUserId, _id: cancelUserId },
				}
			: {
					__typename: "InferenceOneTimeScanStatus_Running",
					totalNumberOfDatasets: records.length,
					isFolderDecompositionComplete:
						query.triggerQueryProgress.triggerQueryDecompositionStatus ===
						"ALL_DATASETS_COLLECTED",
				}
		: records.some((record) => record.status === "CANCELLED")
			? {
					__typename: "InferenceOneTimeScanStatus_Cancelled",
					totalNumberOfDatasets: records.length,
					isFolderDecompositionComplete: true,
					cancelled: attribution(finishedAt, cancelUserId),
				}
			: {
					__typename: "InferenceOneTimeScanStatus_Complete",
					totalNumberOfDatasets: records.length,
					isFolderDecompositionComplete: true,
					finishedAt: new Date(finishedAt).toISOString(),
				};
	return {
		__typename: "InferenceScan_OneTime",
		rid,
		scope: ridOnly(query.triggerQueryRecord.scopeRid),
		filter: filterView(
			trigger.triggerQueryLogic?.scanAllResourcesInFilter?.resourceFilter
				?.resourceLogicalMatchers,
			trigger.triggerQueryLogic?.scanAllResourcesInFilter?.resourceFilter
				?.includedResourceTypes ?? [],
		),
		created: attribution(
			query.triggerQueryRecord.triggeringTimestampMillis,
			query.triggerQueryRecord.triggeringUserId,
		),
		summary: summaryFor(records),
		matchConditions: conditions,
		inferenceActions: actions,
		status,
		postScanActionRecords: [],
		rowSelectionStrategy:
			trigger.scanParameters?.subsetScanConfig?.type === "maxScannedRowsCount"
				? {
					__typename: "InferenceRowSelectionStrategy_RandomSample",
					sampleSize:
						trigger.scanParameters?.subsetScanConfig?.maxScannedRowsCount ?? 0,
				}
				: { __typename: "InferenceRowSelectionStrategy_All" },
		scanSchedule: { __typename: "InferenceScanSchedule_Manual" },
		_id: rid,
	};
};

export const readableScanView = async (rid: string) => ((await mayReadScan(rid)) ? inferenceScanView(rid) : null);

export const readableScanData = async (triggerQueryRid: string) => {
	const scan = (await mayReadScan(triggerQueryRid)) ? inferenceScanData(triggerQueryRid) : undefined;
	if (!scan) return undefined;
	const records = await readableRecords(scan.records.map((record) => ({ ...record, triggerQueryRid })));
	return { ...scan, records };
};

export default {
	name: "foundry-inference",
	prefix,
	async handle(ctx: Ctx) {
		const path = ctx.path.slice(prefix.length);
		const response =
			(path.startsWith("/match-condition/")
				? await matchConditionRoutes(ctx, path.slice("/match-condition".length))
				: undefined) ??
			(path.startsWith("/inference-action/")
				? await actionRoutes(ctx, path.slice("/inference-action".length))
				: undefined) ??
			(path.startsWith("/inference-event-listener/")
				? await eventListener(
						ctx,
						path.slice("/inference-event-listener".length),
					)
				: undefined) ??
			(path.startsWith("/inference-run-service/")
				? await runService(ctx, path.slice("/inference-run-service".length))
				: undefined) ??
			(path.startsWith("/dispatch-v2/")
				? await dispatch(ctx, path.slice("/dispatch-v2".length))
				: undefined) ??
			(path === "/lms/requestProposal"
				? await proposal(ctx)
				: undefined);
		return response ?? endpointNotFound("FoundryInference", ctx.method, ctx.path);
	},
} satisfies Service;
