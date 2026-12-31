import { randomUUID } from "node:crypto";
import { authorize, READ, requireWrite, requireWriteOn } from "../lib/access";
import { pg } from "../db";
import { getUser } from "../lib/accounts";
import { conjureErrorResponse, invalidArgument } from "../lib/conjure";
import { findRecord } from "../lib/dataset-records";
import { currentUser } from "../lib/current-user";
import { branchByVersion, branchOf, branchVersionRid, customActionTypes, masterBranchRid, modifyOntology, versionRid, withBranchView } from "../lib/ontology-changes";
import { safeRegexTest } from "../lib/safe-regex";
import { byRid } from "../lib/store";
import { type Ctx, json, type Service } from "../router";
import objectsWriteback, { actions, writeTargetsOf } from "./objects-writeback";
import { cast, objectTypes } from "./phonograph2-objects";

type Scenario = {
	scenarioRid: string;
	createdBy: string;
	createdAt: string;
	status: string;
	base?: unknown;
	actionRids: string[];
	rebasedAt?: string;
	mergedAt?: string;
};
export const scenarios = new Map<string, Scenario>();
const prefix = "/actions/api";

const iso = (value: unknown) =>
	value instanceof Date ? value.toISOString() : (value as string | undefined);

const persistScenario = async (scenario: Scenario) => {
	await pg`insert into action_scenarios (scenario_rid, created_by, created_at, status, base, action_rids, rebased_at, merged_at)
		values (${scenario.scenarioRid}, ${scenario.createdBy}, ${scenario.createdAt}, ${scenario.status}, ${(scenario.base ?? null) as object | null}, ${scenario.actionRids as object}, ${scenario.rebasedAt ?? null}, ${scenario.mergedAt ?? null})
		on conflict (scenario_rid) do update set created_by = excluded.created_by, created_at = excluded.created_at, status = excluded.status, base = excluded.base, action_rids = excluded.action_rids, rebased_at = excluded.rebased_at, merged_at = excluded.merged_at`;
};

const scenarioRows =
	await pg`select scenario_rid, created_by, created_at, status, base, action_rids, rebased_at, merged_at from action_scenarios order by seq`;
for (const row of scenarioRows) {
	scenarios.set(row.scenario_rid, {
		scenarioRid: row.scenario_rid,
		createdBy: row.created_by,
		createdAt: iso(row.created_at) as string,
		status: row.status,
		base: row.base ?? undefined,
		actionRids: row.action_rids ?? [],
		rebasedAt: iso(row.rebased_at),
		mergedAt: iso(row.merged_at),
	});
}

type ActionResponse = {
	actionRid?: string;
	outcome?: { success?: { actionRid?: string } };
};

type ScenarioAction = (typeof actions extends Map<string, infer T>
	? T
	: never) & {
	scenarioRid: string;
};

const actionRidFrom = (data: ActionResponse) =>
	data.actionRid ?? data.outcome?.success?.actionRid;

const scenarioActions = (scenario: Scenario): ScenarioAction[] =>
	scenario.actionRids.flatMap((rid) => {
		const action = actions.get(rid);
		return action ? [{ ...action, scenarioRid: scenario.scenarioRid }] : [];
	});

const scenarioEdits = (scenario: Scenario) =>
	scenarioActions(scenario).flatMap((action) =>
		action.edits.map((edit) => ({ actionRid: action.actionRid, ...edit })),
	);

const actionEditOf = ({ kind, type, pk, before, after }: ReturnType<typeof scenarioEdits>[number]) => {
	const typed = (name: string, raw: string | undefined) => cast(type.fields.find((field) => field.name === name) ?? { name, type: "STRING" }, raw);
	const objectLocator = { objectTypeId: type.id, primaryKey: { [type.primaryKey]: typed(type.primaryKey, pk) } };
	if (kind === "delete") return { type: "deleteObject", deleteObject: { objectLocator } };
	const properties = Object.fromEntries(
		Object.entries(after ?? {})
			.filter(([name, value]) => name !== type.primaryKey && (kind === "create" || before?.[name] !== value))
			.map(([name, value]) => [name, typed(name, value)]),
	);
	return kind === "create"
		? { type: "addObject", addObject: { objectLocator, properties } }
		: { type: "modifyObject", modifyObject: { objectLocator, properties } };
};

const ownScenario = (scenario: Scenario | undefined) => {
	if (!scenario) return undefined;
	const user = currentUser();
	return user.isAdmin || scenario.createdBy === user.id ? scenario : undefined;
};

const notFound = (service: string, thing: string) =>
	json(
		{ errorCode: "NOT_FOUND", errorName: `${service}:${thing}NotFound` },
		{ status: 404 },
	);

type Obj = Record<string, unknown>;

const tableEditPaths = ["/actions/apply/table-edit", "/actions/apply/table-edit-v2"];

const requireActionTargets = async (request: Obj | undefined) => {
	const rids = new Set<string>(writeTargetsOf(request?.actionTypeRid));
	for (const entry of asList(request?.actions)) {
		const inner = asObj(asObj(entry).request ?? entry);
		for (const rid of writeTargetsOf(inner.actionTypeRid ?? request?.actionTypeRid)) rids.add(rid);
		await requireWriteOn(inner.parameters);
	}
	await requireWrite(...rids);
};

const everyoneGroupId = "cddb1cdc-0eff-4dda-a2ff-80c7b405ac00";
const validatePaths = ["/actions/validate", "/actions/validatePreview"];
const applyPaths = ["/actions", "/actionsV2", "/actions/async"];

const isObj = (value: unknown): value is Obj =>
	typeof value === "object" && value !== null && !Array.isArray(value);
const asObj = (value: unknown): Obj => (isObj(value) ? value : {});
const asList = (value: unknown): unknown[] =>
	Array.isArray(value) ? value : [];
const tagOf = (value: unknown) => asObj(value).type as string | undefined;
const bodyOf = (value: unknown) => asObj(asObj(value)[tagOf(value) ?? ""]);

const numeric = (value: unknown) => {
	const parsed =
		typeof value === "number"
			? value
			: typeof value === "string" && value.trim() !== ""
				? Number(value)
				: Number.NaN;
	return Number.isFinite(parsed) ? parsed : undefined;
};

const bound = (value: unknown) =>
	typeof value === "number" ? value : undefined;

const span = (min: unknown, max: unknown) =>
	`between ${bound(min) ?? "any"} and ${bound(max) ?? "any"}`;

const within = (actual: number, body: Obj) => {
	const low = bound(body.min);
	const high = bound(body.max);
	return (low === undefined || actual >= low) && (high === undefined || actual <= high);
};

const isEmptyValue = (value: unknown) =>
	value === undefined ||
	value === null ||
	value === "" ||
	(Array.isArray(value) && value.length === 0);

const coerce = (
	type: string | undefined,
	value: unknown,
): { value: unknown; problem?: string } => {
	if (type === "integer" || type === "long" || type === "short") {
		const parsed = numeric(value);
		return parsed !== undefined && Number.isInteger(parsed)
			? { value: parsed }
			: { value, problem: "must be a whole number" };
	}
	if (type === "double" || type === "float" || type === "decimal") {
		const parsed = numeric(value);
		return parsed !== undefined
			? { value: parsed }
			: { value, problem: "must be a number" };
	}
	if (type === "boolean") {
		if (value === true || value === "true") return { value: true };
		if (value === false || value === "false") return { value: false };
		return { value, problem: "must be true or false" };
	}
	if (type === "date") {
		const valid =
			typeof value === "string" &&
			/^\d{4}-\d{2}-\d{2}$/.test(value) &&
			!Number.isNaN(Date.parse(value));
		return valid ? { value } : { value, problem: "must be a date as YYYY-MM-DD" };
	}
	if (type === "timestamp") {
		return Number.isNaN(Date.parse(String(value)))
			? { value, problem: "must be a timestamp" }
			: { value };
	}
	return { value };
};

const safeTest = (pattern: string, flags: string | undefined, text: string) =>
	safeRegexTest(pattern, flags, text) === true;

const allowedProblem = (allowed: Obj, value: unknown): string | undefined => {
	const body = bodyOf(allowed);
	switch (tagOf(allowed)) {
		case "oneOf": {
			const options = asList(body.values).map(String);
			return options.includes(String(value))
				? undefined
				: `must be one of ${options.join(", ")}`;
		}
		case "range": {
			const parsed = numeric(value);
			if (parsed === undefined) return "must be a number";
			return within(parsed, body)
				? undefined
				: `must be ${span(body.min, body.max)}`;
		}
		case "stringLength": {
			const length = String(value).length;
			return within(length, body)
				? undefined
				: `must be ${span(body.min, body.max)} characters long`;
		}
		case "regex": {
			const pattern = String(body.pattern ?? "");
			const flags = typeof body.flags === "string" ? body.flags : undefined;
			return safeTest(pattern, flags, String(value))
				? undefined
				: `must match ${pattern}`;
		}
		case "dateRange": {
			const parsed = Date.parse(String(value));
			if (Number.isNaN(parsed)) return "must be a date";
			const low = typeof body.min === "string" ? Date.parse(body.min) : Number.NaN;
			const high = typeof body.max === "string" ? Date.parse(body.max) : Number.NaN;
			const early = !Number.isNaN(low) && parsed < low;
			const late = !Number.isNaN(high) && parsed > high;
			return early || late
				? `must be between ${String(body.min ?? "any")} and ${String(body.max ?? "any")}`
				: undefined;
		}
		case "objectSetSize": {
			const size = Array.isArray(value) ? value.length : 1;
			return within(size, body)
				? undefined
				: `must contain ${span(body.min, body.max)} objects`;
		}
		default:
			return undefined;
	}
};

const primaryKeyOf = (raw: unknown) => {
	if (typeof raw === "string") {
		const rid = /\.object\.[^.]+\.(.+)$/.exec(raw);
		return rid ? decodeURIComponent(rid[1]) : raw;
	}
	return String(asObj(raw).primaryKey ?? raw ?? "");
};

const sameValue = (actual: unknown, expected: unknown) => {
	if (actual === undefined || actual === null) return false;
	const left = numeric(actual);
	const right = numeric(expected);
	return left !== undefined && right !== undefined
		? left === right
		: String(actual) === String(expected);
};

const greater = (actual: unknown, expected: unknown) => {
	const left = numeric(actual);
	const right = numeric(expected);
	if (left !== undefined && right !== undefined) return left > right;
	return String(actual ?? "") > String(expected ?? "");
};

const matchesOperator = (
	operator: unknown,
	actual: unknown,
	values: unknown[],
): boolean => {
	const first = values[0];
	switch (tagOf(operator)) {
		case "is":
			return values.some((value) => sameValue(actual, value));
		case "contains":
			return Array.isArray(actual)
				? values.some((value) => actual.some((item) => sameValue(item, value)))
				: values.some((value) => String(actual ?? "").includes(String(value)));
		case "startsWith":
			return values.some((value) => String(actual ?? "").startsWith(String(value)));
		case "endsWith":
			return values.some((value) => String(actual ?? "").endsWith(String(value)));
		case "lessThan":
			return greater(first, actual);
		case "greaterThan":
			return greater(actual, first);
		case "isEmpty":
			return isEmptyValue(actual);
		case "isTrue":
			return actual === true || actual === "true";
		case "isFalse":
			return actual === false || actual === "false";
		default:
			return false;
	}
};

const operatorHolds = (operator: unknown, actual: unknown) => {
	const negated = bodyOf(operator).isNot === true;
	return matchesOperator(operator, actual, asList(bodyOf(operator).values)) !== negated;
};

type Scope = {
	values: Record<string, unknown>;
	userId: string;
	groups: string[];
	property: (parameterId: string, propertyName: string) => unknown;
};

const evaluate = (condition: unknown, scope: Scope): boolean => {
	const body = bodyOf(condition);
	switch (tagOf(condition)) {
		case "alwaysTrue":
			return true;
		case "and":
			return asList(body.subConditions).every((item) => evaluate(item, scope));
		case "or":
			return asList(body.subConditions).some((item) => evaluate(item, scope));
		case "not":
			return !evaluate(body.originalCondition, scope);
		case "currentUserId":
			return body.userId === scope.userId;
		case "groupMembership":
			return scope.groups.includes(String(body.groupId));
		case "parameterValue":
			return operatorHolds(
				body.operator,
				scope.values[String(body.parameterId)],
			);
		case "objectProperty":
			return operatorHolds(
				body.operator,
				scope.property(String(body.parameterId), String(body.propertyName)),
			);
		default:
			return false;
	}
};

const userOnly = (condition: unknown): boolean => {
	const body = bodyOf(condition);
	switch (tagOf(condition)) {
		case "currentUserId":
		case "groupMembership":
		case "alwaysTrue":
			return true;
		case "and":
		case "or":
			return asList(body.subConditions).every(userOnly);
		case "not":
			return userOnly(body.originalCondition);
		default:
			return false;
	}
};

const userCriteriaResult = async (definition: Obj | undefined) => {
	if (!definition) return { type: "valid", valid: {} };
	const validation = asObj(asObj(definition.actionTypeLogic).validation);
	const level = asObj(
		validation.actionTypeLevelValidationV2 ?? validation.actionTypeLevelValidation,
	);
	const account = await getUser(currentUser().id);
	const scope: Scope = {
		values: {},
		userId: currentUser().id,
		groups: [everyoneGroupId, ...(account?.groups ?? [])],
		property: () => undefined,
	};
	const failedCriteria = Object.entries(asObj(level.rules))
		.map(([ruleId, rule]) => ({ ruleId, rule: asObj(rule) }))
		.filter(({ rule }) => userOnly(rule.condition) && !evaluate(rule.condition, scope))
		.map(({ ruleId, rule }) => ({
			ruleId,
			failureMessage: String(rule.failureMessage ?? `${ruleId} failed`),
		}));
	return failedCriteria.length
		? { type: "invalid", invalid: { failedCriteria } }
		: { type: "valid", valid: {} };
};

const customDefinition = (rid: unknown) =>
	typeof rid === "string"
		? (customActionTypes().find(
				(def) => asObj(asObj(def).metadata).rid === rid,
			) as Obj | undefined)
		: undefined;

type Outcome = {
	ok: boolean;
	response: Obj;
	problems: { parameterRid: string; message: string }[];
	failedSubmissionCriteria: { ruleId: string; failureMessage: string }[];
};

const refusedBy = ({ problems, failedSubmissionCriteria }: Outcome) =>
	conjureErrorResponse("INVALID_ARGUMENT", "Default:InvalidArgument", { problems, failedSubmissionCriteria }, { status: 400 });

const validateAgainst = async (
	definition: Obj,
	parameters: unknown,
): Promise<Outcome> => {
	const metadata = asObj(definition.metadata);
	const validation = asObj(asObj(definition.actionTypeLogic).validation);
	const parameterValidations = asObj(validation.parameterValidations);
	const requested = asObj(parameters);
	const declared = Object.values(asObj(metadata.parameters)).map(asObj);
	const byName = new Map<string, Obj>();
	const values: Record<string, unknown> = {};
	const parameterResults: Record<string, unknown> = {};
	const problems: Outcome["problems"] = [];

	for (const param of declared) {
		const id = String(param.id);
		const rid = String(param.rid ?? id);
		byName.set(id, param);
		byName.set(rid, param);
		const raw = requested[rid] ?? requested[id];
		const rules = asObj(
			asObj(asObj(parameterValidations[id]).defaultValidation).validation,
		);
		const required = tagOf(rules.required) === "required";
		const typed = isEmptyValue(raw)
			? { value: raw, problem: undefined }
			: coerce(tagOf(param.type), raw);
		values[id] = typed.value;
		values[rid] = typed.value;
		const message = isEmptyValue(raw)
			? required
				? `${id} is required`
				: undefined
			: (typed.problem ?? allowedProblem(asObj(rules.allowedValues), typed.value));
		parameterResults[rid] = message
			? {
					type: "failedResult",
					failedResult: {
						display: { visibility: { type: "visible", visible: {} } },
						allowedValues: { type: "text", text: {} },
						required: required
							? { type: "required", required: {} }
							: { type: "notRequired", notRequired: {} },
						message,
						failedValidations: [],
					},
				}
			: {
					type: "validResult",
					validResult: {
						display: { visibility: { type: "visible", visible: {} } },
						allowedValues: { type: "text", text: {} },
						required: required
							? { type: "required", required: {} }
							: { type: "notRequired", notRequired: {} },
					},
				};
		if (message) problems.push({ parameterRid: rid, message });
	}

	const account = await getUser(currentUser().id);
	const objectRows = new Map(
		await Promise.all(
			[...byName.keys()].map(async (parameterId) => {
				const objectTypeId = String(
					bodyOf(byName.get(parameterId)?.type).objectTypeId ?? "",
				);
				const type = objectTypes().find((item) => item.id === objectTypeId);
				const key = primaryKeyOf(values[parameterId]);
				const row =
					type && key && (await authorize(type.datasetRid, READ)).allowed
						? await findRecord(type.datasetRid, type.primaryKey, key).catch(
								() => undefined,
							)
						: undefined;
				return [parameterId, row] as const;
			}),
		),
	);
	const scope: Scope = {
		values,
		userId: currentUser().id,
		groups: [everyoneGroupId, ...(account?.groups ?? [])],
		property: (parameterId, propertyName) =>
			objectRows.get(parameterId)?.[propertyName],
	};

	const level = asObj(
		asObj(validation.actionTypeLevelValidationV2 ?? validation.actionTypeLevelValidation),
	);
	const rules = asObj(level.rules);
	const ordered = [
		...new Set([...asList(level.ordering).map(String), ...Object.keys(rules)]),
	].filter((ruleId) => ruleId in rules);
	const criteria: Record<string, unknown> = {};
	const failedSubmissionCriteria: Outcome["failedSubmissionCriteria"] = [];
	for (const ruleId of ordered) {
		const rule = asObj(rules[ruleId]);
		if (evaluate(rule.condition, scope)) {
			criteria[ruleId] = { type: "valid", valid: {} };
			continue;
		}
		const failureMessage = String(rule.failureMessage ?? `${ruleId} failed`);
		criteria[ruleId] = { type: "invalid", invalid: { failureMessage } };
		failedSubmissionCriteria.push({ ruleId, failureMessage });
	}

	const ok = problems.length === 0 && failedSubmissionCriteria.length === 0;
	const type = ok ? "validResponse" : "invalidResponse";
	return {
		ok,
		problems,
		failedSubmissionCriteria,
		response: {
			type,
			[type]: { parameterResults, results: criteria, invalidDependencies: [] },
			result: ok ? "VALID" : "INVALID",
			failedSubmissionCriteria,
		},
	};
};

export const submissionCriteriaFor = async (actionTypeRid: string, parameters: unknown) => {
	const definition = customDefinition(actionTypeRid);
	if (!definition) return [];
	const outcome = await validateAgainst(definition, parameters);
	const results = asObj(asObj(outcome.response[String(outcome.response.type)]).results);
	return Object.entries(results).map(([ruleId, result]) => ({
		ruleId,
		result: tagOf(result) === "valid" ? "VALID" : "INVALID",
		configuredFailureMessage: String(
			asObj(bodyOf(result)).failureMessage ?? "",
		) || undefined,
	}));
};

const service = {
	name: "actions",
	prefix,
	async handle(ctx: Ctx) {
		const path = ctx.path.slice(prefix.length);
		const request = await ctx.body();
		if (ctx.method === "POST" && validatePaths.includes(path)) {
			const draft = path === "/actions/validatePreview" && isObj(request?.actionType) ? request.actionType : undefined;
			const definition = draft ?? customDefinition(request?.actionTypeRid);
			if (definition) {
				const outcome = await validateAgainst(definition, request?.parameters);
				return json(outcome.response);
			}
		}
		if (
			ctx.method === "POST" &&
			path === "/actions/validate-actions-user-criteria-for-user"
		) {
			const rids = asList(request?.actionTypeRids).map(String);
			const results: Record<string, unknown> = {};
			for (const rid of rids) results[rid] = await userCriteriaResult(customDefinition(rid));
			return json({ results });
		}
		if (ctx.method === "POST" && path === "/actions/bulk-validate") {
			const entries: Record<string, { actionTypeRid?: string; parameters?: unknown }> =
				request?.validationRequests ??
				Object.fromEntries(
					(request?.requests ?? request?.actions ?? []).map(
						(entry: unknown, index: number) => [String(index), entry],
					),
				);
			const definitions = Object.values(entries).map((entry) =>
				customDefinition(entry?.actionTypeRid),
			);
			if (definitions.some(Boolean)) {
				const validationResults: Record<string, unknown> = {};
				for (const [id, entry] of Object.entries(entries)) {
					const definition = customDefinition(entry?.actionTypeRid);
					validationResults[id] = definition
						? (await validateAgainst(definition, entry?.parameters)).response
						: await (
								await objectsWriteback.handle({
									...ctx,
									path: `${prefix}/actions/validate`,
									method: "POST",
									body: async () => entry,
								})
							)?.json();
				}
				return json({
					validationResults,
					results: Object.values(validationResults),
					validations: Object.values(validationResults),
				});
			}
		}
		if (ctx.method === "POST" && tableEditPaths.includes(path)) {
			await requireActionTargets(request);
			const entries = asList(request?.actions);
			for (const [index, entry] of entries.entries()) {
				const inner = asObj(asObj(entry).request ?? entry);
				const definition = customDefinition(inner.actionTypeRid ?? request?.actionTypeRid);
				if (!definition) continue;
				const outcome = await validateAgainst(definition, inner.parameters);
				if (outcome.ok) continue;
				const ordered = path.endsWith("-v2") && tagOf(request?.submissionMode) === "submitValidEntriesInOrderUntilFirstFailure";
				if (!ordered) return refusedBy(outcome);
				const before = index
					? await objectsWriteback.handle({ ...ctx, body: async () => ({ ...request, actions: entries.slice(0, index) }) })
					: undefined;
				if (before && !before.ok) return before;
				const applied = before ? await before.json() : { type: "responses", responses: { responses: {}, synchronouslyPropagated: true } };
				const stopped = Object.values(applied.responses.responses).some((response) => tagOf(response) !== "success");
				for (const [offset, rest] of entries.slice(index).entries()) {
					const { requestId, rowId } = asObj(rest);
					applied.responses.responses[String(requestId ?? rowId ?? index + offset)] = offset || stopped
						? { type: "unattempted", unattempted: {} }
						: { type: "failure", failure: { type: "unexpectedErrorInformation", unexpectedErrorInformation: {} } };
				}
				return json(applied);
			}
		}
		if (ctx.method === "POST" && applyPaths.includes(path)) {
			await requireWriteOn(request?.parameters ?? request?.requests);
			await requireActionTargets(request);
			const definition = customDefinition(request?.actionTypeRid);
			if (definition) {
				const outcome = await validateAgainst(definition, request?.parameters);
				if (!outcome.ok) return refusedBy(outcome);
			}
		}
		const requestedTypes = request?.actionTypes;
		const adaptedRequest = Array.isArray(requestedTypes)
			? {
					...request,
					actionTypeRids: requestedTypes.map((entry) =>
						typeof entry === "string" ? entry : entry?.actionTypeRid ?? entry?.rid,
					),
				}
			: request;
		const ontologyPath = path.match(/^\/actions\/types\/load\/all\/([^/]+)(?:\/([^/]+))?$/);
		const ontologyRid = ontologyPath ? decodeURIComponent(ontologyPath[1]) : request?.ontologyRid;
		const version = ontologyPath?.[2] ? decodeURIComponent(ontologyPath[2]) : request?.ontologyVersion;
		const isActionTypeLoad = path.startsWith("/actions/types/load");
		const branchRid = isActionTypeLoad ? request?.ontologyBranchRid : undefined;
		const branch = branchRid ? branchOf(branchRid) : branchByVersion(version);
		if (isActionTypeLoad) {
			const validBranch = !branchRid || branchRid === masterBranchRid || branch?.status === "active";
			const resolvedVersion = branch ? branchVersionRid(branch) : versionRid();
			if (!validBranch || (version && version !== resolvedVersion) || (ontologyRid && ontologyRid !== "ri.ontology.main.ontology.fossantir"))
				return conjureErrorResponse("NOT_FOUND", "ActionTypesService:OntologyVersionNotFound");
		}
		const invoke = () => Promise.resolve(objectsWriteback.handle({ ...ctx, body: async () => adaptedRequest }));
		const existing = branch ? await withBranchView(branch, invoke) : await invoke();
		if (existing) {
			const scenarioRid =
				ctx.url.searchParams.get("maybeScenarioRid") ??
				ctx.url.searchParams.get("scenarioRid") ??
				adaptedRequest?.maybeScenarioRid ??
				adaptedRequest?.scenarioRid;
			if (
				existing.ok &&
				scenarioRid &&
				["/actions", "/actionsV2", "/actions/async"].includes(path)
			) {
				const scenario = ownScenario(scenarios.get(scenarioRid));
				if (scenario) {
					const data = await existing.clone().json();
					const actionRid = actionRidFrom(data);
					if (actionRid && !scenario.actionRids.includes(actionRid)) {
						scenario.actionRids.push(actionRid);
						await persistScenario(scenario);
					}
				}
			}
			if (!isActionTypeLoad || !existing.ok) return existing;
			const response = await existing.json();
			for (const definition of Object.values(response.actionTypes ?? {})) {
				const metadata =
					(
						definition as {
							metadata?: { parameters?: Record<string, { rid?: string }> };
							parameters?: Record<string, { rid?: string }>;
						}
					).metadata ??
					(definition as {
						parameters?: Record<string, { rid?: string }>;
					});
				for (const [rid, parameter] of Object.entries(
					metadata.parameters ?? {},
				))
					parameter.rid ??= rid;
			}
			const paged = Boolean(ontologyPath?.[2]);
			const pageSize = request?.pageSizeLimit ?? request?.pageSize ?? (paged ? 500 : undefined);
			if (path.startsWith("/actions/types/load/all") && pageSize != null) {
				const size = Number(pageSize);
				const offset = Number(request.pageToken ?? 0);
				if (!Number.isSafeInteger(size) || size < 1 || !Number.isSafeInteger(offset) || offset < 0) return conjureErrorResponse("INVALID_ARGUMENT");
				const all = response.actionTypeList as { metadata: { rid: string } }[];
				const actionTypeList = all.slice(offset, offset + size);
				return json({ actionTypeList, actionTypes: paged ? actionTypeList : Object.fromEntries(actionTypeList.map(def => [def.metadata.rid, def])), nextPageToken: offset + size < all.length ? String(offset + size) : null });
			}
			const versioned = path === "/actions/types/load/versioned";
			if (versioned || path === "/actions/types/loadFromOntology") {
				const references = asList(
					requestedTypes ?? request?.actionTypeRids ?? request?.rids ?? request?.versionedActionTypeRids,
				);
				const matches = references.map((entry) => {
					const ref = asObj(entry);
					const rid = typeof entry === "string" ? entry : ref.actionTypeRid ?? ref.rid;
					const def = typeof rid === "string" && Object.hasOwn(response.actionTypes, rid)
						? response.actionTypes[rid]
						: null;
					const matchesVersion = !versioned || ref.version == null || def?.metadata.version === ref.version;
					const matchesOntology = ref.ontologyRid == null || ref.ontologyRid === "ri.ontology.main.ontology.fossantir";
					return [rid, matchesVersion && matchesOntology ? def : null] as const;
				});
				return json({
					actionTypes: Array.isArray(requestedTypes)
						? matches.map(([, def]) => def)
						: Object.fromEntries(matches.filter(([, def]) => def !== null)),
				});
			}
			const requestedRids = adaptedRequest?.actionTypeRids ?? adaptedRequest?.rids;
			if ((path === "/actions/types/load" || path === "/actions/types/load/enriched/metadata") && Array.isArray(requestedRids) && requestedRids.length === 0)
				return json({ ...response, actionTypes: {} });
			return json(response);
		}

		if (ctx.method === "POST" && path === "/scenarios/resolve-scenario-forks") {
			const requested = request?.scenarioRids ?? (request?.scenarioRid !== undefined ? [request.scenarioRid] : []);
			if (!Array.isArray(requested) || requested.some((rid) => typeof rid !== "string" || !rid.trim())) return invalidArgument();
			const rids = [...new Set<string>(requested)];
			const rows = await pg`select scenario_rid, created_by, created_at, status, action_rids from action_scenarios where scenario_rid = any(${rids}::text[])`;
			const byScenarioRid = new Map(rows.map((row) => [row.scenario_rid, row]));
			const forks: Record<string, unknown> = {};
			for (const rid of rids) {
				const row = byScenarioRid.get(rid);
				if (!row) return notFound("OntologyScenariosService", "Scenario");
				const scenario = ownScenario({
					scenarioRid: row.scenario_rid,
					createdBy: row.created_by,
					createdAt: iso(row.created_at) as string,
					status: row.status,
					actionRids: row.action_rids ?? [],
				});
				if (!scenario) return notFound("OntologyScenariosService", "Scenario");
				forks[rid] = { scenarioRid: scenario.scenarioRid, actionRids: scenario.actionRids, editedEntityTypes: [...new Set(scenarioEdits(scenario).map((edit) => edit.type.rid))] };
			}
			return json({ forks });
		}
		if (
			ctx.method === "POST" &&
			(path === "/actions/scenarios" || path === "/scenarios/create-scenario")
		) {
			const body = await ctx.body();
			const owningRid =
				ctx.url.searchParams.get("owningRid") ?? body?.owningRid;
			if (owningRid && !byRid(owningRid)) {
				return notFound("ScenarioService", "Resource");
			}
			const scenarioRid = `ri.actions.main.scenario.${crypto.randomUUID()}`;
			const scenario: Scenario = {
				scenarioRid,
				createdBy: currentUser().id,
				createdAt: new Date().toISOString(),
				status: "AVAILABLE",
				base: body?.base,
				actionRids: [],
			};
			scenarios.set(scenarioRid, scenario);
			await persistScenario(scenario);
			return json(path === "/actions/scenarios" ? scenario : { scenarioRid });
		}
		const scenarioMatch = path.match(
			/^\/(?:actions\/)?scenarios\/([^/]+)(?:\/(actions|rebase|attemptMerge|version|runs))?$/,
		);
		if (
			scenarioMatch &&
			((ctx.method === "GET" &&
				(!scenarioMatch[2] ||
					["actions", "version", "runs"].includes(scenarioMatch[2]))) ||
				(ctx.method === "POST" &&
					["rebase", "attemptMerge", "runs"].includes(scenarioMatch[2])))
		) {
			const scenario = ownScenario(scenarios.get(decodeURIComponent(scenarioMatch[1])));
			if (!scenario) return notFound("ScenarioService", "Scenario");
			if (scenarioMatch[2] === "actions") {
				return json({ values: scenarioActions(scenario), nextPageToken: null });
			}
			if (scenarioMatch[2] === "version") {
				return json({
					version: {
						scenarioRid: scenario.scenarioRid,
						versionRid: `${scenario.scenarioRid}.version.${scenario.actionRids.length}`,
						actionRids: scenario.actionRids,
						createdAt: scenario.createdAt,
					},
				});
			}
			if (scenarioMatch[2] === "runs") {
				return json({
					values: scenario.actionRids.map((actionRid) => ({
						runRid: `ri.actions.main.run.${actionRid.slice(actionRid.lastIndexOf(".") + 1)}`,
						actionRid,
						scenarioRid: scenario.scenarioRid,
						status: "SUCCEEDED",
					})),
					nextPageToken: null,
				});
			}
			if (scenarioMatch[2] === "rebase") {
				scenario.status = "AVAILABLE";
				scenario.rebasedAt = new Date().toISOString();
				await persistScenario(scenario);
			}
			if (scenarioMatch[2] === "attemptMerge") {
				scenario.status = "MERGED";
				scenario.mergedAt = new Date().toISOString();
				await persistScenario(scenario);
			}
			return json({
				...scenario,
				editedEntityTypes: [
					...new Set(scenarioEdits(scenario).map((edit) => edit.type.rid)),
				],
				edits: scenarioEdits(scenario),
			});
		}
		if (
			ctx.method === "POST" &&
			[
				"/scenarios/get-scenario-edited-entity-types",
				"/scenarios/get-scenario-edited-entities",
				"/scenarios/get-scenario-edits",
				"/scenarios/get-scenario-entity-changes",
				"/scenarios/get-conflicting-objects",
			].includes(path)
		) {
			const body = await ctx.body();
			const scenario = ownScenario(scenarios.get(body?.scenarioRid));
			if (!scenario) {
				return notFound("OntologyScenariosService", "Scenario");
			}
			const edits = scenarioEdits(scenario);
			if (path.endsWith("edited-entity-types")) {
				return json({
					entityTypeRids: [...new Set(edits.map((edit) => edit.type.rid))].map((objectTypeRid) => ({ type: "objectTypeRid", objectTypeRid })),
				});
			}
			if (path.endsWith("edited-entities")) {
				if (body?.entityTypeRid?.type === "linkTypeRid")
					return json({ data: { type: "linkedObjectPairs", linkedObjectPairs: [] }, nextPageToken: null });
				const objectTypeRid = body?.entityTypeRid?.objectTypeRid;
				if (typeof objectTypeRid !== "string") return invalidArgument();
				const objectRids = [...new Set(edits.filter((edit) => edit.type.rid === objectTypeRid).map((edit) => `ri.phonograph2-objects.main.object.${edit.type.id}.${encodeURIComponent(edit.pk)}`))];
				const start = Math.max(0, Number(body.pageToken) || 0);
				const end = start + Math.min(1000, Math.max(1, Number(body.pageSize) || 1000));
				return json({
					data: { type: "objectRids", objectRids: objectRids.slice(start, end) },
					nextPageToken: end < objectRids.length ? String(end) : null,
				});
			}
			if (path.endsWith("edits")) return json({ edits: edits.map(actionEditOf), nextPageToken: null });
			if (path.endsWith("entity-changes")) {
				return json({
					changes: edits.map((edit) => ({
						type: edit.kind,
						objectTypeRid: edit.type.rid,
						primaryKey: { [edit.type.primaryKey]: edit.pk },
						before: edit.before,
						after: edit.after,
						actionRid: edit.actionRid,
					})),
					nextPageToken: null,
				});
			}
			const ownActions = new Set(scenario.actionRids);
			const latestEdits = new Map(edits.map((edit) => [`${edit.type.rid}:${edit.pk}`, edit]));
			const conflictingObjects = [...latestEdits.values()].filter((edit) => {
				const original = actions.get(edit.actionRid);
				const baseline = scenario.rebasedAt ?? original?.appliedAt ?? scenario.createdAt;
				return [...actions.values()].some((action) => !ownActions.has(action.actionRid) && !action.reverted && action.appliedAt > baseline && action.edits.some((other) => other.type.rid === edit.type.rid && other.pk === edit.pk && JSON.stringify(other.after) !== JSON.stringify(edit.after)));
			}).map((edit) => ({ objectTypeRid: edit.type.rid, primaryKey: { [edit.type.primaryKey]: edit.pk } }));
			return json({
				values: conflictingObjects,
				nextPageToken: null,
				conflictingObjects,
			});
		}
		if (ctx.method === "POST" && path === "/actions/getStagingMediaSet") {
			const request = await ctx.body();
			return request?.actionTypeRid
				? json({ errorCode: "NOT_FOUND", errorName: "Actions:ActionStagingMediaSetDoesNotExist", errorInstanceId: randomUUID(), parameters: { actionTypeRid: request.actionTypeRid } }, { status: 404 })
				: json({ mediaSetRid: null, mediaSet: null });
		}
		if (ctx.method === "GET" && /^\/actions\/runs\/[^/]+$/.test(path)) {
			const actionRid = decodeURIComponent(path.slice("/actions/runs/".length));
			if (!actions.has(actionRid)) return notFound("ActionsService", "Action");
			return json({
				runRid: `ri.actions.main.run.${randomUUID()}`,
				actionRid,
				status: "SUCCEEDED",
			});
		}
		if (ctx.method === "POST" && path === "/actions/runs") {
			return json({ values: [], nextPageToken: null });
		}
		if (ctx.method === "POST" && path === "/actions/types/modify") {
			const ontologyRid = ctx.url.searchParams.get("ontologyRid") ?? "ri.ontology.main.ontology.fossantir";
			if (ontologyRid !== "ri.ontology.main.ontology.fossantir") return conjureErrorResponse("NOT_FOUND");
			await requireWriteOn(ontologyRid);
			if (!currentUser().isAdmin) return conjureErrorResponse("PERMISSION_DENIED");
			const input = asObj(request);
			return json(await modifyOntology({
				actionTypesToCreate: asObj(input.actionTypesToCreate),
				actionTypesToUpdate: asObj(input.actionTypesToUpdate),
				actionTypesToDelete: input.actionTypesToDelete,
				ontologyBranchRid: input.ontologyBranchRid,
			}));
		}
		return undefined;
	},
} satisfies Service;

export const actionRoutes: Service = {
	...service,
	prefix: `${prefix}/actions`,
};

export default service;
