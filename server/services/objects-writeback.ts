import { assertAccess, authorize, READ, requireWrite, WRITE } from "../lib/access";
import { geometryValue } from "../lib/geo-writeback";
import { conjureErrorResponse } from "../lib/conjure";
import { bare } from "../lib/own-keys";
import { invalidateDataset } from "../lib/object-store";
import { randomUUID } from "node:crypto";
import { kvGet, kvWriter, pg } from "../db";
import { parseCsv, stringifyCsv } from "../lib/csv";
import { rawFileRecords as fileRecords } from "../lib/dataset-records";
import { isVirtual } from "../lib/dataset-rows";
import { emitObjectEdit } from "../lib/object-changes";
import {
	hasPostWritebackEffects,
	runPostWritebackEffects,
	runPreWritebackWebhook,
	type SideEffect,
} from "../lib/action-effects";
import { currentUser } from "../lib/current-user";
import { customActionTypes } from "../lib/ontology-changes";
import {
	branches,
	byRid,
	datasetSources,
	type Field,
	files,
	filesOf,
	flush,
	linkTypeDefs,
	me,
	objectTypeDefs,
	resources,
	schemaOf,
	schemas,
	sourceOf,
	transactions,
	txnsOf,
} from "../lib/store";
import { connectionOf, dialectOf } from "../query/executor";
import { quoteIdent, quoteTable } from "../query/sql";
import { vulcanAutoIdColumn, vulcanTypeClass } from "../lib/vulcan";
import { json, type Service } from "../router";
import { editLog } from "./edits";

const prefix = "/actions/api";

type Row = Record<string, string>;
type ObjectType = {
	id: string;
	rid: string;
	datasetRid: string;
	primaryKey: string;
	fields: Field[];
};
type Kind = "create" | "modify" | "delete";
type Edit = {
	kind: Kind;
	type: ObjectType;
	pk: string;
	before: Row | null;
	after: Row | null;
};
type ActionRecord = {
	actionRid: string;
	actionTypeRid: string;
	parameters: Record<string, unknown>;
	edits: Edit[];
	appliedAt: string;
	reverted: boolean;
	appliedBy?: string;
	sideEffects?: SideEffect[];
};
type Problem = { parameterRid?: string; message: string };

const typeRid = (id: string) => `ri.ontology.main.object-type.${id}`;
const objectRid = (typeId: string, pk: string) =>
	`ri.phonograph2-objects.main.object.${typeId}.${encodeURIComponent(pk)}`;
const actionTypeRid = (kind: Kind, typeId: string) =>
	`ri.actions.main.action-type.${kind}-${typeId}`;
const parameterRid = (kind: Kind, typeId: string, name: string) =>
	`ri.actions.main.parameter.${kind}-${typeId}.${name}`;
const kinds: Kind[] = ["create", "modify", "delete"];

const objectTypes = (): ObjectType[] =>
	resources
		.filter(
			(r) =>
				r.type === "dataset" &&
				!r.rid.startsWith("ri.foundry.main.dataset.writeback-"),
		)
		.flatMap((r) => {
			const fields = schemaOf(r.rid)?.fields;
			if (!fields?.length) return [];
			return [
				{
					id: r.name,
					rid: typeRid(r.name),
					datasetRid: r.rid,
					primaryKey: fields[0].name,
					fields,
				},
			];
		});

const typeById = (id: string | undefined) =>
	id
		? objectTypes().find(
				(t) => t.id === id || t.rid === id || t.datasetRid === id,
			)
		: undefined;

const parseTable = (text: string) => {
	const [cols = [], ...lines] = parseCsv(text);
	return {
		cols,
		rows: lines.map(
			(cells) =>
				Object.fromEntries(cols.map((c, i) => [c, cells[i] ?? ""])) as Row,
		),
	};
};

const csvFiles = (t: ObjectType) =>
	filesOf(t.datasetRid).filter((f) => f.path.endsWith(".csv"));

const rowsOf = (t: ObjectType) =>
	(isVirtual(t.datasetRid) ? [] : fileRecords(t.datasetRid)) as Row[];

const csvOf = (cols: string[], rows: Row[]) =>
	stringifyCsv([cols, ...rows.map((r) => cols.map((c) => r[c] ?? ""))]);

const writeRows = (
	file: (typeof files)[number],
	cols: string[],
	rows: Row[],
) => {
	file.content = csvOf(cols, rows);
	file.sizeBytes = Buffer.byteLength(file.content);
};

const store = (t: ObjectType, pk: string, next: Row | null, mode: Kind) => {
	const list = csvFiles(t);
	if (mode === "create") {
		const file = list[list.length - 1];
		if (!file || !next) return false;
		const { cols, rows } = parseTable(file.content);
		writeRows(file, cols, [...rows, next]);
		return true;
	}
	for (const file of list) {
		const { cols, rows } = parseTable(file.content);
		const idx = rows.findIndex((r) => r[t.primaryKey] === pk);
		if (idx < 0) continue;
		if (next) rows[idx] = next;
		else rows.splice(idx, 1);
		writeRows(file, cols, rows);
		return true;
	}
	return false;
};

const unwrap = (v: unknown, depth = 0): unknown => {
	if (v === null || typeof v !== "object" || Array.isArray(v) || depth > 3)
		return v;
	const o = v as Record<string, unknown>;
	if (typeof o.type !== "string" || ["Point", "LineString", "Polygon"].includes(o.type)) return v;
	if (o.type === "null") return null;
	return unwrap(o[o.type], depth + 1);
};

const cellValue = (value: unknown) => {
	if (value === null || value === undefined) return "";
	if (typeof value === "object") return JSON.stringify(value);
	return String(value);
};

const normalize = (
	kind: Kind,
	t: ObjectType,
	params: Record<string, unknown> | undefined,
) => {
	const base = `ri.actions.main.parameter.${kind}-${t.id}.`;
	return Object.fromEntries(
		Object.entries(params ?? {}).map(([k, v]) => [
			k.startsWith(base) ? k.slice(base.length) : k,
			unwrap(v),
		]),
	);
};

const ruleKinds = {
	addObjectRule: "create",
	modifyObjectRule: "modify",
	deleteObjectRule: "delete",
} as const;

const resolveCustom = (rid: string | undefined) => {
	const action = customActionTypes().find((def) => def.metadata.rid === rid);
	const rule = action?.actionTypeLogic?.logic?.rules?.find(
		(item: { type: string }) => item.type in ruleKinds,
	);
	if (!action || !rule) return undefined;
	const inner = rule[rule.type] as {
		objectTypeId?: string;
		propertyValues?: Record<string, { parameterId?: string }>;
		objectToModify?: string;
		objectToDelete?: string;
	};
	const type = typeById(inner.objectTypeId);
	if (!type) return undefined;
	return {
		kind: ruleKinds[rule.type as keyof typeof ruleKinds] as Kind,
		type,
		inner,
	};
};

const customParameters = (
	custom: NonNullable<ReturnType<typeof resolveCustom>>,
	params: Record<string, unknown> | undefined,
) => {
	const byId = Object.fromEntries(
		Object.entries(params ?? {}).map(([key, value]) => [
			key.slice(key.lastIndexOf(".") + 1),
			value,
		]),
	);
	const values: Record<string, unknown> = Object.fromEntries(
		Object.entries(custom.inner.propertyValues ?? {}).flatMap(
			([property, ref]) =>
				ref?.parameterId && ref.parameterId in byId
					? [[property, byId[ref.parameterId]]]
					: [],
		),
	);
	const target = custom.inner.objectToModify ?? custom.inner.objectToDelete;
	if (target && target in byId) values.objectRid = byId[target];
	return values;
};

const functionRuleOf = (rid: string | undefined) => {
	const action = customActionTypes().find((def) => def.metadata.rid === rid);
	const rule = action?.actionTypeLogic?.logic?.rules?.find(
		(item: { type: string }) =>
			item.type === "functionRule" || item.type === "batchedFunctionRule",
	);
	if (!rule) return undefined;
	const inner = rule[rule.type] as {
		functionRid?: string;
		functionVersion?: string;
		functionInputValues?: Record<string, unknown>;
	};
	return inner?.functionRid ? inner : undefined;
};

type FunctionEdit = {
	type?: string;
	objectTypeId?: string;
	primaryKey?: unknown;
	properties?: Record<string, unknown>;
};

const functionInputs = (
	rule: NonNullable<ReturnType<typeof functionRuleOf>>,
	params: Record<string, unknown> | undefined,
) => {
	const byId = Object.fromEntries(
		Object.entries(params ?? {}).map(([key, value]) => [
			key.slice(key.lastIndexOf(".") + 1),
			unwrap(value),
		]),
	);
	return Object.fromEntries(
		Object.entries(rule.functionInputValues ?? {}).map(([name, ref]) => {
			const r = ref as { type?: string; parameterId?: string; logicRuleValue?: { parameterId?: string } } | undefined;
			const parameterId = r?.parameterId ?? r?.logicRuleValue?.parameterId;
			if (parameterId) return [name, byId[parameterId]];
			return [name, unwrap(ref)];
		}),
	);
};

const executeFunctionRule = async (
	rule: NonNullable<ReturnType<typeof functionRuleOf>>,
	params: Record<string, unknown> | undefined,
) => {
	const { default: executor } = await import("./function-executor");
	const version =
		rule.functionVersion ??
		(await import("./function-registry")).functionVersionsOf(
			String(rule.functionRid),
		)?.[0];
	const url = new URL(
		`http://localhost/function-executor/api/functions/${encodeURIComponent(String(rule.functionRid))}/versions/${encodeURIComponent(String(version))}/execute`,
	);
	const response = await executor.handle({
		path: url.pathname,
		url,
		method: "POST",
		req: new Request(url, { method: "POST" }),
		body: async () => ({ parameters: functionInputs(rule, params) }),
	});
	const payload = (await response?.json()) as
		| {
				executionResult?: {
					type: string;
					success?: { returnValue?: unknown };
					failed?: { type?: string; runtimeError?: { message?: string } };
				};
		  }
		| undefined;
	const result = payload?.executionResult;
	if (result?.type !== "success")
		return {
			problem:
				result?.failed?.runtimeError?.message ??
				result?.failed?.type ??
				"the function did not run",
		};
	const value = result.success?.returnValue;
	const edits = Array.isArray(value)
		? value
		: Array.isArray((value as { edits?: unknown })?.edits)
			? (value as { edits: unknown[] }).edits
			: [];
	return { edits: edits as FunctionEdit[] };
};

const applyFunctionRule = async (
	rule: NonNullable<ReturnType<typeof functionRuleOf>>,
	request: { actionTypeRid?: string; parameters?: Record<string, unknown> },
) => {
	const executed = await executeFunctionRule(rule, request.parameters);
	if ("problem" in executed)
		return {
			error: failure(
				400,
				"Actions:FunctionExecutionRuntimeError",
				String(executed.problem),
			),
		};
	const planned: { kind: Kind; type: ObjectType; pk: string; values: Record<string, unknown> }[] = [];
	for (const item of executed.edits) {
		const kind = (
			{ create: "create", addObject: "create", modify: "modify", modifyObject: "modify", delete: "delete", deleteObject: "delete" } as Record<string, Kind>
		)[String(item?.type)];
		const type = typeById(item?.objectTypeId);
		if (!kind || !type)
			return {
				error: failure(
					400,
					"Actions:FunctionExecutionRuntimeError",
					`the function returned an unknown edit ${JSON.stringify(item)}`,
				),
			};
		const refused = await writeRefused(type);
		if (refused) return refused;
		await requireWrite(type.datasetRid);
		const params: Record<string, unknown> = { ...(item.properties ?? {}) };
		if (kind === "create" && item.primaryKey != null)
			params[type.primaryKey] = item.primaryKey;
		if (kind !== "create") params.objectRid = objectRid(type.id, String(item.primaryKey));
		const { problems, pk, values } = check(kind, type, params);
		if (problems.length || pk === undefined)
			return {
				error: failure(
					400,
					"Default:InvalidArgument",
					problems[0]?.message ?? "invalid function edit",
					{ problems },
				),
			};
		delete values.objectRid;
		planned.push({ kind, type, pk, values });
	}
	const actionRid = actionRidOf();
	const appliedAt = new Date().toISOString();
	const meta = { actionRid, actionTypeRid: String(request.actionTypeRid), appliedAt };
	const edits = planned.flatMap((p) => run(p.kind, p.type, p.pk, p.values, meta) ?? []);
	return record(request, actionRid, appliedAt, edits);
};

const record = (
	request: { actionTypeRid?: string; parameters?: Record<string, unknown> },
	actionRid: string,
	appliedAt: string,
	edits: Edit[],
) => {
	const entry = {
		actionRid,
		actionTypeRid: request.actionTypeRid as string,
		parameters: request.parameters ?? {},
		edits,
		appliedAt,
		reverted: false,
		appliedBy: currentUser().id,
		sideEffects: [] as SideEffect[],
	};
	actions.set(actionRid, entry);
	track(persistAction(entry));
	if (hasPostWritebackEffects(entry.actionTypeRid))
		track(
			runPostWritebackEffects(entry).then((effects) => {
				entry.sideEffects.push(...effects);
				return persistAction(entry);
			}),
		);
	return { actionRid, edit: edits[0] };
};

const resolveAction = (rid: string | undefined) => {
	const custom = resolveCustom(rid);
	if (custom) return { kind: custom.kind, type: custom.type, custom };
	const m =
		/^ri\.actions\.main\.action-type\.(create|modify|delete)-(.+)$/.exec(
			rid ?? "",
		);
	if (!m) return undefined;
	const t = typeById(m[2]);
	return t ? { kind: m[1] as Kind, type: t } : undefined;
};

const targetPk = (t: ObjectType, p: Record<string, unknown>) => {
	const rid = p.objectRid ?? p.object ?? p.objectRids;
	if (rid && typeof rid === "object" && !Array.isArray(rid)) {
		const locator = rid as {
			objectTypeId?: string;
			primaryKey?: Record<string, unknown>;
		};
		if (locator.objectTypeId !== t.id) return undefined;
		const value = unwrap(locator.primaryKey?.[t.primaryKey]);
		return value == null ? undefined : String(value);
	}
	const direct =
		typeof rid === "string"
			? rid
			: Array.isArray(rid) && typeof rid[0] === "string"
				? rid[0]
				: undefined;
	const m = direct
		? /^ri\.phonograph2-objects\.main\.object\.([^.]+)\.(.+)$/.exec(direct)
		: null;
	if (m) return m[1] === t.id ? decodeURIComponent(m[2]) : undefined;
	const pk = p.primaryKey ?? p[t.primaryKey];
	if (pk === undefined || pk === null) return undefined;
	const plain =
		typeof pk === "object"
			? unwrap((pk as Record<string, unknown>)[t.primaryKey] ?? pk)
			: pk;
	return plain === undefined || plain === null ? undefined : String(plain);
};

const check = (
	kind: Kind,
	t: ObjectType,
	params: Record<string, unknown> | undefined,
): { problems: Problem[]; pk?: string; values: Record<string, unknown> } => {
	const values = normalize(kind, t, params);
	const problems: Problem[] = [];
	const bad = (name: string, message: string) =>
		problems.push({ parameterRid: parameterRid(kind, t.id, name), message });

	for (const f of t.fields) {
		const v = values[f.name];
		if (kind === "create" && ["map_points", "map_shapes"].includes(t.id) && !f.nullable && (v === undefined || v === null || v === "")) bad(f.name, `${f.name} is required`);
		if (v === undefined || v === null) continue;
		if (["GEOPOINT", "GEOHASH", "GEOSHAPE"].includes(f.type.toUpperCase())) {
			const geometry = geometryValue(v, f.type);
			if (!geometry) bad(f.name, `${f.name} must be a valid WGS84 ${f.type.toLowerCase()}`);
			else values[f.name] = geometry;
		}
		const s = String(v);
		const numeric = [
			"INTEGER",
			"LONG",
			"SHORT",
			"DOUBLE",
			"FLOAT",
			"DECIMAL",
		].includes(f.type);
		if (numeric && s !== "" && Number.isNaN(Number(s)))
			bad(f.name, `${f.name} must be a number`);
	}

	if (isVirtual(t.datasetRid)) {
		bad(
			kind === "create" ? t.primaryKey : "objectRid",
			"the backing dataset is virtual and read-only",
		);
		return { problems, values };
	}

	if (kind === "create") {
		const autoId = vulcanAutoIdColumn(t.id);
		const given = values[t.primaryKey];
		if (
			autoId === t.primaryKey &&
			(given === undefined || given === null || given === "")
		) {
			const generated = randomUUID();
			values[t.primaryKey] = generated;
			return { problems, pk: generated, values };
		}
		if (given === undefined || given === null || given === "") {
			bad(t.primaryKey, `${t.primaryKey} is required`);
			return { problems, values };
		}
		const pk = String(given);
		if (rowsOf(t).some((r) => r[t.primaryKey] === pk))
			bad(t.primaryKey, `an object with ${t.primaryKey} ${pk} already exists`);
		return { problems, pk, values };
	}

	const pk = targetPk(t, values);
	if (pk === undefined) {
		bad("objectRid", "an object is required");
		return { problems, values };
	}
	if (!rowsOf(t).some((r) => r[t.primaryKey] === pk))
		bad("objectRid", `object ${pk} not found`);
	const edited = values[t.primaryKey];
	if (kind === "modify" && edited !== undefined && edited !== null) {
		const next = String(edited);
		if (next === "") bad(t.primaryKey, `${t.primaryKey} is required`);
		else if (next !== pk && rowsOf(t).some((r) => r[t.primaryKey] === next))
			bad(t.primaryKey, `an object with ${t.primaryKey} ${next} already exists`);
	}
	return { problems, pk, values };
};

export const actions = new Map<string, ActionRecord>();

const pendingWrites = new Set<Promise<unknown>>();

const track = (write: Promise<unknown>) => {
	const tracked = write.catch(() => undefined).finally(() => pendingWrites.delete(tracked));
	pendingWrites.add(tracked);
};

const persistAction = async (record: ActionRecord) => {
	await pg`insert into action_records (action_rid, action_type_rid, parameters, edits, applied_at, reverted, applied_by, side_effects)
		values (${record.actionRid}, ${record.actionTypeRid}, ${record.parameters as object}, ${record.edits as object}, ${record.appliedAt}, ${record.reverted}, ${record.appliedBy ?? null}, ${(record.sideEffects ?? []) as object})
		on conflict (action_rid) do update set action_type_rid = excluded.action_type_rid, parameters = excluded.parameters, edits = excluded.edits, applied_at = excluded.applied_at, reverted = excluded.reverted, applied_by = excluded.applied_by, side_effects = excluded.side_effects`;
};

const actionRows =
	await pg`select action_rid, action_type_rid, parameters, edits, applied_at, reverted, applied_by, side_effects from action_records order by seq`;
for (const row of actionRows) {
	actions.set(row.action_rid, {
		actionRid: row.action_rid,
		actionTypeRid: row.action_type_rid,
		parameters: row.parameters ?? {},
		edits: row.edits ?? [],
		appliedAt:
			row.applied_at instanceof Date
				? row.applied_at.toISOString()
				: row.applied_at,
		reverted: row.reverted,
		appliedBy: row.applied_by ?? undefined,
		sideEffects: row.side_effects ?? [],
	});
}

const actionRidOf = () => `ri.actions.main.action.${randomUUID()}`;

export type EntryFailure =
	| "type"
	| "columns"
	| "pk"
	| "exists"
	| "notFound"
	| "invalid";

export const entryEdit = (
	typeId: string,
	kind: Kind,
	params: Record<string, unknown>,
	dryRun = false,
):
	| { ok: true; pk: string; objectRid: string }
	| { ok: false; reason: EntryFailure; problems: string[] } => {
	const t = typeById(typeId);
	if (!t)
		return { ok: false, reason: "type", problems: ["object type not found"] };
	const unknown = Object.keys(params).filter(
		(key) => key !== "objectRid" && !t.fields.some((f) => f.name === key),
	);
	if (unknown.length)
		return {
			ok: false,
			reason: "columns",
			problems: unknown.map((key) => `column ${key} not found`),
		};
	const checked = check(kind, t, params);
	if (checked.problems.length || checked.pk === undefined) {
		const messages = checked.problems.map((problem) => problem.message);
		const reason: EntryFailure = messages.some((m) =>
			m.includes("already exists"),
		)
			? "exists"
			: messages.some((m) => m.includes("is required"))
				? "pk"
				: messages.some((m) => m.includes("not found"))
					? "notFound"
					: "invalid";
		return { ok: false, reason, problems: messages };
	}
	const result = {
		ok: true as const,
		pk: checked.pk,
		objectRid: objectRid(t.id, checked.pk),
	};
	if (dryRun) return result;
	const edit = run(kind, t, checked.pk, checked.values);
	if (!edit)
		return { ok: false, reason: "invalid", problems: ["the write failed"] };
	return { ...result, pk: edit.pk, objectRid: objectRid(t.id, edit.pk) };
};

const failure = (
	status: number,
	errorName: string,
	message: string,
	extra: Record<string, unknown> = {},
) =>
	json(
		{
			errorCode: status === 404 ? "NOT_FOUND" : "INVALID_ARGUMENT",
			errorName,
			errorInstanceId: randomUUID(),
			parameters: { message, ...extra },
		},
		{ status },
	);

export const applyObjectStorageEdit = (
	kind: Kind,
	t: ObjectType,
	pk: string,
	values: Record<string, unknown>,
	meta?: { actionRid: string; actionTypeRid: string; appliedAt: string },
) => {
	const before = rowsOf(t).find((r) => r[t.primaryKey] === pk) ?? null;
	const edited = values[t.primaryKey];
	const nextPk =
		kind === "modify" && edited !== undefined && edited !== null
			? String(edited)
			: pk;
	const after: Row | null =
		kind === "delete"
			? null
			: {
					...(before ?? {}),
					...Object.fromEntries(
						t.fields.flatMap((f) =>
							f.name in values
								? [[f.name, cellValue(values[f.name])]]
								: kind === "create"
									? [[f.name, ""]]
									: [],
						),
					),
					[t.primaryKey]: nextPk,
				};
	if (!store(t, pk, after, kind)) return undefined;
	const edit: Edit = { kind, type: t, pk: nextPk, before, after };
	void emitObjectEdit({
		kind,
		typeId: t.id,
		typeRid: t.rid,
		primaryKey: nextPk,
		primaryKeyField: t.primaryKey,
		objectRid: objectRid(t.id, nextPk),
		before,
		after,
		actionRid: meta?.actionRid,
	});
	const ts = meta?.appliedAt ?? new Date().toISOString();
	editLog.push({
		object: { objectTypeRid: t.rid, primaryKey: { [t.primaryKey]: nextPk } },
		entry: {
			actionRid: meta?.actionRid,
			actionTypeRid: meta?.actionTypeRid,
			edit: {
				type: kind,
				objectRid: objectRid(t.id, nextPk),
				properties: after ?? before ?? {},
				...(kind === "modify" && before ? { previous: before } : {}),
			},
			attribution: { timestamp: ts, user: me.id },
			editsVersion: String(editLog.length + 1),
		},
	});
	return edit;
};

const run = applyObjectStorageEdit;

const writeRefused = async (type: ObjectType) => {
	const decision = await authorize(type.rid, WRITE);
	if (decision.allowed) return undefined;
	return {
		error: conjureErrorResponse(
			decision.reason === "organization" ? "NOT_FOUND" : "PERMISSION_DENIED",
			decision.reason === "organization"
				? "Default:NotFound"
				: "Actions:PermissionDenied",
			{ objectTypeRid: type.rid, operation: WRITE },
		),
	};
};

const apply = async (request: {
	actionTypeRid?: string;
	parameters?: Record<string, unknown>;
}) => {
	const rule = functionRuleOf(request.actionTypeRid);
	if (rule) return applyFunctionRule(rule, request);
	const resolved = resolveAction(request.actionTypeRid);
	if (!resolved)
		return {
			error: failure(
				404,
				"Default:NotFound",
				`unknown action type ${request.actionTypeRid}`,
			),
		};
	const refused = await writeRefused(resolved.type);
	if (refused) return refused;
	await requireWrite(resolved.type.datasetRid);
	const { problems, pk, values } = check(
		resolved.kind,
		resolved.type,
		"custom" in resolved
			? customParameters(resolved.custom, request.parameters)
			: request.parameters,
	);
	if (problems.length || pk === undefined) {
		return {
			error: failure(
				400,
				"Default:InvalidArgument",
				problems[0]?.message ?? "invalid parameters",
				{ problems },
			),
		};
	}
	const actionRid = actionRidOf();
	const appliedAt = new Date().toISOString();
	const edit = run(resolved.kind, resolved.type, pk, values, {
		actionRid,
		actionTypeRid: request.actionTypeRid as string,
		appliedAt,
	});
	if (!edit)
		return {
			error: failure(
				400,
				"Default:InvalidArgument",
				"the object could not be written",
			),
		};
	return record(request, actionRid, appliedAt, [edit]);
};

const validation = (request: {
	actionTypeRid?: string;
	parameters?: Record<string, unknown>;
}) => {
	const resolved = resolveAction(request.actionTypeRid);
	if (!resolved && functionRuleOf(request.actionTypeRid))
		return {
			type: "validResponse",
			validResponse: {
				parameterResults: {},
				results: {},
				invalidDependencies: [],
			},
			result: "VALID",
			failedSubmissionCriteria: [],
		};
	if (!resolved)
		return {
			type: "invalidResponse",
			invalidResponse: {
				sectionResults: {},
				securityRequirementsResults: {},
				parameterResults: {},
				results: {},
				invalidDependencies: [],
			},
			result: "INVALID",
		};
	if ("custom" in resolved)
		return {
			type: "validResponse",
			validResponse: {
				parameterResults: {},
				results: {},
				invalidDependencies: [],
			},
			result: "VALID",
			failedSubmissionCriteria: [],
		};
	const checked = resolved
		? check(resolved.kind, resolved.type, request.parameters)
		: undefined;
	const problems = checked?.problems ?? [{ message: "unknown action type" }];
	const names = resolved
		? [
				...(resolved.kind === "delete"
					? []
					: resolved.type.fields.map((field) => field.name)),
				...(resolved.kind === "create" ? [] : ["objectRid"]),
			]
		: [];
	const parameterResults = Object.fromEntries(
		names.map((name) => {
			const existing = checked?.pk
				? rowsOf(resolved.type).find(
						(row) => row[resolved.type.primaryKey] === checked.pk,
					)
				: undefined;
			const rid = parameterRid(resolved.kind, resolved.type.id, name);
			const problem = problems.find((problem) => problem.parameterRid === rid);
			const type = problem ? "failedResult" : "validResult";
			const required =
				name === "objectRid" ||
				(resolved.kind === "create" && name === resolved.type.primaryKey)
					? "required"
					: "notRequired";
			return [
				rid,
				{
					type,
					[type]: {
						display: {
							visibility:
								name === "objectRid"
									? { type: "hidden", hidden: {} }
									: { type: "visible", visible: {} },
							...(existing && name !== "objectRid"
								? {
										prefill: {
											type: "dataValue",
											dataValue: {
												type: "string",
												string: existing[name] ?? "",
											},
										},
									}
								: {}),
						},
						allowedValues: {
							type: "allowedValues",
							allowedValues:
								name === "objectRid"
									? { type: "empty", empty: {} }
									: { type: "text", text: {} },
						},
						required: { type: required, [required]: {} },
						...(problem
							? { message: problem.message, failedValidations: [] }
							: {}),
					},
				},
			];
		}),
	);
	const type = problems.length ? "invalidResponse" : "validResponse";
	return {
		type,
		[type]: { parameterResults, results: {}, invalidDependencies: [] },
		result: problems.length ? "INVALID" : "VALID",
		failedSubmissionCriteria: [],
	};
};

const actionTypeDef = (kind: Kind, t: ObjectType) => {
	const rid = actionTypeRid(kind, t.id);
	const autoId = vulcanAutoIdColumn(t.id);
	const fields = kind === "delete" ? [] : t.fields;
	const names = [
		...(kind === "create" ? [] : ["objectRid"]),
		...fields.map((f) => f.name),
	];
	const label = `${kind.charAt(0).toUpperCase()}${kind.slice(1)} ${t.id}`;
	return {
		metadata: {
			rid,
			apiName: `${kind}-${t.id}`,
			version: "0.0.1",
			status: { type: "active", active: {} },
			displayMetadata: {
				displayName: label,
				description: `${label} object`,
				icon: null,
				typeClasses: [],
			},
			parameters: Object.fromEntries(
				names.map((n) => [
					parameterRid(kind, t.id, n),
					{
						id: n,
						rid: parameterRid(kind, t.id, n),
						type:
							n === "objectRid"
								? {
										type: "objectReference",
										objectReference: { objectTypeId: t.id },
									}
								: { type: "string", string: {} },
						displayMetadata: {
							displayName: n,
							description: null,
							typeClasses:
								kind === "create" && n !== "objectRid"
									? vulcanTypeClass(t.id, n)
									: [],
						},
						required:
							n === "objectRid" || (kind === "create" && n !== autoId && (n === t.primaryKey || (["map_points", "map_shapes"].includes(t.id) && fields.some((f) => f.name === n && !f.nullable)))),
					},
				]),
			),
			parameterOrdering: names.map((n) => parameterRid(kind, t.id, n)),
			sections: {},
			formContentOrdering: [],
			submissionConfiguration: {},
		},
		actionTypeLogic: {
			logic: { rules: [] },
			effects: {},
			notifications: [],
			validation: {
				actionTypeLevelValidation: { rules: {}, ordering: [] },
				parameterValidations: Object.fromEntries(
					names.map((n) => {
						const required =
							n === "objectRid" ||
							(kind === "create" && n === t.primaryKey && n !== autoId);
						return [
							n,
							{
								conditionalOverrides: [],
								structFieldValidations: {},
								defaultValidation: {
									display: {
										visibility:
											n === "objectRid"
												? { type: "hidden", hidden: {} }
												: { type: "editable", editable: {} },
										renderHint:
											n === "objectRid"
												? { type: "dropdown", dropdown: {} }
												: { type: "textInput", textInput: {} },
									},
									validation: {
										required: required
											? { type: "required", required: {} }
											: { type: "notRequired", notRequired: {} },
										allowedValues:
											n === "objectRid"
												? { type: "objectQuery", objectQuery: {} }
												: { type: "text", text: {} },
									},
								},
							},
						];
					}),
				),
				sectionValidations: {},
			},
		},
	};
};

export const allActionTypes = () => [
	...objectTypes().flatMap((t) => kinds.map((k) => actionTypeDef(k, t))),
	...customActionTypes(),
];

const maxTableBatchSize = 1000;

const byRidMap = (defs: ReturnType<typeof allActionTypes>) =>
	Object.fromEntries(defs.map((d) => [d.metadata.rid, d]));

const actionEditsOf = (rec: ActionRecord) => ({
	type: "compactEditsData",
	compactEditsData: {
		editedObjectTypes: [...new Set(rec.edits.map((edit) => edit.type.rid))],
	},
});

const editsOf = (rec: ActionRecord) => ({
	actionRid: rec.actionRid,
	edits: rec.edits.map((e) => ({
		type: e.kind,
		objectRid: objectRid(e.type.id, e.pk),
		objectTypeRid: e.type.rid,
		primaryKey: { [e.type.primaryKey]: e.pk },
		properties: e.after ?? e.before ?? {},
	})),
	attribution: { timestamp: rec.appliedAt, user: rec.appliedBy ?? me.id },
});

const objectEditKinds = { create: "addObject", modify: "modifyObject", delete: "deleteObject" } as const;
const editsDataOf = (rec: ActionRecord) => ({
	type: "editsData",
	editsData: {
		edits: {
			edits: rec.edits.map((edit) => {
				const type = objectEditKinds[edit.kind];
				return {
					type: "objectEdit",
					objectEdit: { objectRid: objectRid(edit.type.id, edit.pk), objectTypeRid: edit.type.rid, objectEditType: { type, [type]: {} } },
				};
			}),
		},
	},
});

const actionObjectRids = (rec: ActionRecord) => [
	...new Set(
		rec.edits.flatMap((edit) => [edit.type.rid, objectRid(edit.type.id, edit.pk)]),
	),
];

const canAccessAction = async (rec: ActionRecord, operation: string) => {
	if (currentUser().isAdmin) return true;
	for (const rid of actionObjectRids(rec))
		if (!(await authorize(rid, operation)).allowed) return false;
	return true;
};

const revertState = (rec: ActionRecord | undefined) => {
	if (!rec) return { invalid: "notFound" };
	if (rec.reverted) return { invalid: "alreadyReverted" };
	const later = rec.edits.some((e) => {
		const cur =
			rowsOf(e.type).find((r) => r[e.type.primaryKey] === e.pk) ?? null;
		return JSON.stringify(cur) !== JSON.stringify(e.after);
	});
	return later ? { invalid: "laterEdits" } : { invalid: undefined };
};

type Locator = { objectTypeId: string; primaryKey: Record<string, unknown> };

const scalarOf = (value: unknown): unknown => {
	if (!value || typeof value !== "object" || Array.isArray(value)) return value;
	const tagged = value as Record<string, unknown>;
	return typeof tagged.type === "string" && tagged.type in tagged
		? tagged[tagged.type]
		: value;
};

const extractLocators = (obj: unknown): Locator[] => {
	if (typeof obj === "string") {
		const m = /^ri\.phonograph2-objects\.main\.object\.([^.]+)\.(.+)$/.exec(obj);
		const t = m && typeById(m[1]);
		return t && m
			? [
					{
						objectTypeId: t.id,
						primaryKey: { [t.primaryKey]: decodeURIComponent(m[2]) },
					},
				]
			: [];
	}
	if (!obj || typeof obj !== "object") return [];
	const rec = obj as Record<string, unknown>;
	if (rec.objectTypeId && rec.primaryKey) return [rec as Locator];
	return Object.values(rec).flatMap(extractLocators);
};

const sameObject = (loc: Locator, typeId: string, pkName: string, pk: string) =>
	loc.objectTypeId === typeId &&
	String(scalarOf(loc.primaryKey[pkName] ?? Object.values(loc.primaryKey)[0])) ===
		String(pk);

const actionTypeRidsIn = (filter: unknown): string[] => {
	if (typeof filter === "string")
		return filter.startsWith("ri.actions.main.action-type.") ? [filter] : [];
	if (!filter || typeof filter !== "object") return [];
	return Object.values(filter as Record<string, unknown>).flatMap(actionTypeRidsIn);
};

const preWriteback = async (request: {
	actionTypeRid?: string;
	parameters?: Record<string, unknown>;
}) => {
	if (!resolveAction(request.actionTypeRid) && !functionRuleOf(request.actionTypeRid))
		return undefined;
	const effect = await runPreWritebackWebhook(
		String(request.actionTypeRid),
		request.parameters,
	);
	if (!effect || effect.status === "succeeded") return undefined;
	return failure(
		400,
		"Actions:SynchronousWebhookFailed",
		effect.error ?? "the writeback webhook failed",
		{ webhookRid: effect.webhookRid },
	);
};

export const actionDatasetOf = (rid: string | undefined) =>
	resolveAction(rid)?.type.datasetRid;

export const settleActionWrites = () => Promise.all([...pendingWrites]);

export const writeTargetsOf = (actionTypeRid: unknown) => {
	if (typeof actionTypeRid !== "string") return [];
	const resolved = resolveAction(actionTypeRid);
	return resolved ? [resolved.type.datasetRid] : [];
};

const svc: Service = {
	name: "objects-writeback",
	prefix,
	handle: async (ctx) => {
		const response = await handleRequest(ctx);
		await Promise.all(pendingWrites);
		return response;
	},
};

const handleRequest: Service["handle"] = async ({ path, method, body }) => {
		const rest = path.slice(prefix.length);
		if (!rest.startsWith("/actions")) return undefined;
		const route = rest.slice("/actions".length);
		const b = method === "GET" ? {} : ((await body()) ?? {});

		if (
			method === "POST" &&
			(route === "" || route === "V2" || route === "sV2")
		) {
			const blocked = await preWriteback(b);
			if (blocked) return blocked;
			const r = await apply(b);
			if ("error" in r) return r.error;
			return json(
				route === ""
					? { actionRid: r.actionRid, synchronouslyPropagated: true }
					: {
							outcome: {
								type: "success",
								success: {
									actionRid: r.actionRid,
									synchronouslyPropagated: true,
									actionEdits: actionEditsOf(
										actions.get(r.actionRid) as ActionRecord,
									),
								},
							},
						},
			);
		}

		if (method === "POST" && route === "/async") {
			const blocked = await preWriteback(b);
			if (blocked) return blocked;
			const r = await apply(b);
			if ("error" in r) return r.error;
			return json({ actionRid: r.actionRid });
		}

		if (
			method === "POST" &&
			(route === "/apply/table-edit" || route === "/apply/table-edit-v2")
		) {
			if (!Array.isArray(b.actions) || !b.actions.length || b.actions.length > maxTableBatchSize) {
				return failure(
					400,
					"Default:InvalidArgument",
					`actions must contain between 1 and ${maxTableBatchSize} entries`,
				);
			}
			const ordered =
				b.submissionMode?.type === "submitValidEntriesInOrderUntilFirstFailure";
			const snapshots = objectTypes()
				.flatMap((type) => csvFiles(type))
				.map((file) => ({
					file,
					content: file.content,
					sizeBytes: file.sizeBytes,
				}));
			const logLength = editLog.length;
			const applied: string[] = [];
			const responses: Record<string, unknown> = {};
			const legacyResponses: {
				actionRid: string;
				synchronouslyPropagated: boolean;
			}[] = [];
			let failed = false;
			for (const [index, entry] of b.actions.entries()) {
				const id = entry?.requestId ?? entry?.rowId ?? String(index);
				if (failed) {
					responses[id] = { type: "unattempted", unattempted: {} };
					continue;
				}
				const request = entry?.request ?? entry ?? {};
				const result = await apply({
					actionTypeRid: request.actionTypeRid ?? b.actionTypeRid,
					parameters: request.parameters,
				});
				if ("error" in result) {
					if (!ordered || route === "/apply/table-edit") {
						for (const snapshot of snapshots) {
							snapshot.file.content = snapshot.content;
							snapshot.file.sizeBytes = snapshot.sizeBytes;
							invalidateDataset(snapshot.file.datasetRid);
						}
						editLog.length = logLength;
						for (const rid of applied) actions.delete(rid);
						track(
							Promise.all(
							applied.map(
								(rid) =>
									pg`delete from action_records where action_rid = ${rid}`,
							),
							),
						);
						return result.error;
					}
					failed = true;
					responses[id] = {
						type: "failure",
						failure: {
							type: "unexpectedErrorInformation",
							unexpectedErrorInformation: {},
						},
					};
					continue;
				}
				applied.push(result.actionRid);
				const success = {
					actionRid: result.actionRid,
					synchronouslyPropagated: true,
					actionEdits: actionEditsOf(
						actions.get(result.actionRid) as ActionRecord,
					),
				};
				legacyResponses.push(success);
				responses[id] = { type: "success", success };
			}
			if (route === "/apply/table-edit")
				return json({ responses: legacyResponses });
			return json({
				type: "responses",
				responses: { responses, synchronouslyPropagated: true },
			});
		}

		if (
			method === "POST" &&
			(route === "/validate" || route === "/validatePreview")
		)
			return json(validation(b));

		if (method === "POST" && route === "/bulk-validate") {
			const requests: Record<
				string,
				{ actionTypeRid?: string; parameters?: Record<string, unknown> }
			> =
				b.validationRequests ??
				Object.fromEntries(
					(b.requests ?? b.actions ?? []).map(
						(
							request: {
								actionTypeRid?: string;
								parameters?: Record<string, unknown>;
							},
							index: number,
						) => [String(index), request],
					),
				);
			const validationResults = Object.fromEntries(
				Object.entries(requests).map(([id, request]) => [
					id,
					validation(request),
				]),
			);
			return json({
				validationResults,
				results: Object.values(validationResults),
				validations: Object.values(validationResults),
			});
		}

		if (
			method === "POST" &&
			route === "/validate-actions-user-criteria-for-user"
		) {
			const rids: string[] = b.actionTypeRids ?? [];
			return json({
				results: Object.fromEntries(
					rids.map((r) => [r, { type: "valid", valid: {} }]),
				),
			});
		}

		if (method === "POST" && route === "/log/object/batch") {
			const filter = (b.filter ?? {}) as Record<string, unknown>;
			const locators = extractLocators(filter.objectLocatorFilter ?? b);
			if (!locators.length) return json({ values: [], nextPageToken: null });
			const typeRids = actionTypeRidsIn(filter.actionTypeFilter);
			const usedAsParameter =
				(filter.objectLocatorFilter as { type?: string } | undefined)?.type !==
				"objectEdited";

			const match = (rec: ActionRecord) =>
				(!typeRids.length || typeRids.includes(rec.actionTypeRid)) &&
				(rec.edits.some((edit) =>
					locators.some((loc) =>
						sameObject(loc, edit.type.id, edit.type.primaryKey, edit.pk),
					),
				) ||
					(usedAsParameter &&
						extractLocators(rec.parameters).some((param) =>
							locators.some((loc) =>
								sameObject(
									loc,
									param.objectTypeId,
									Object.keys(param.primaryKey)[0] ?? "",
									String(scalarOf(Object.values(param.primaryKey)[0])),
								),
							),
						)));

			const matches: ActionRecord[] = [];
			for (const rec of actions.values())
				if (match(rec) && (await canAccessAction(rec, READ))) matches.push(rec);
			matches.sort((x, y) => (x.appliedAt < y.appliedAt ? 1 : -1));
			const offset = Math.max(0, Number.parseInt(String(b.pagingToken ?? "0"), 10) || 0);
			const size = Math.max(1, Number(b.batchSize) || 50);
			const page = matches.slice(offset, offset + size);
			const nextPageToken =
				offset + size < matches.length ? String(offset + size) : null;

			const values = page.map((rec) => ({
				action: {
					actionRid: rec.actionRid,
					actionTypeRid: rec.actionTypeRid,
					actionTypeVersion: "0.0.1",
					actionAttribution: {
						createdAt: rec.appliedAt,
						createdBy: rec.appliedBy ?? me.id,
					},
					parameters: { parameters: rec.parameters },
					reverted: rec.reverted,
				},
				sideEffects: rec.sideEffects ?? [],
			}));

			return json({ values, nextPageToken });
		}

		if (method === "GET" && route.startsWith("/getApplyStatus/")) {
			const rid = decodeURIComponent(route.slice("/getApplyStatus/".length));
			const submitted = actions.get(rid);
			if (!submitted || !(await canAccessAction(submitted, READ)))
				return json({ status: { type: "actionNotFound", actionNotFound: {} } });
			return json({
				status: {
					type: "actionSubmitted",
					actionSubmitted: {
						stages: {
							actionWritingOntologyEdits: {
								status: {
									type: "completed",
									completed: {
										startedAt: actions.get(rid)?.appliedAt,
										finishedAt: actions.get(rid)?.appliedAt,
									},
								},
							},
						},
					},
				},
			});
		}

		if (method === "GET" && route.startsWith("/edits/")) {
			const rec = actions.get(
				decodeURIComponent(route.slice("/edits/".length)),
			);
			if (!rec || !(await canAccessAction(rec, READ)))
				return failure(404, "Actions:ActionNotFound", "action not found");
			for (const datasetRid of new Set(rec.edits.map((e) => e.type.datasetRid)))
				await assertAccess(datasetRid);
			return json(editsOf(rec));
		}

		if (method === "POST" && (route === "/edits-v2" || route === "/edits-v3")) {
			const rids = [b.actionRids, b.actionTypeRids].find(Array.isArray) ?? [b.actionRid];
			const records: ActionRecord[] = [];
			for (const rid of rids) {
				const rec = actions.get(rid);
				if (!rec || !(await canAccessAction(rec, READ)))
					return failure(404, "Actions:ActionNotFound", "action not found");
				records.push(rec);
			}
			return json({
				actionEdits: Object.fromEntries(
					records.map((rec) => [rec.actionRid, actionEditsOf(rec)]),
				),
				editedObjectsAndLinks: Object.fromEntries(
					records.map((rec) => [rec.actionRid, editsDataOf(rec)]),
				),
			});
		}

		if (method === "POST" && route === "/revert/validate") {
			const found = actions.get(b.actionRid);
			const s = revertState(
				found && (await canAccessAction(found, WRITE)) ? found : undefined,
			);
			return json(
				s.invalid
					? { type: "invalid", invalid: { type: s.invalid, [s.invalid]: {} } }
					: { type: "valid", valid: {} },
			);
		}

		if (method === "POST" && route === "/revert") {
			const found = actions.get(b.actionRid);
			if (found)
				await requireWrite(...new Set(found.edits.map((e) => e.type.datasetRid)));
			const rec =
				found && (await canAccessAction(found, WRITE)) ? found : undefined;
			const s = revertState(rec);
			if (!rec || s.invalid) {
				return json({
					type: "failure",
					failure: {
						type: "invalid",
						invalid: { type: s.invalid, [s.invalid as string]: {} },
					},
				});
			}
			for (const e of [...rec.edits].reverse()) {
				if (e.kind === "create") store(e.type, e.pk, null, "delete");
				else if (e.kind === "delete") store(e.type, e.pk, e.before, "create");
				else store(e.type, e.pk, e.before, "modify");
			}
			rec.reverted = true;
			track(persistAction(rec));
			return json({
				type: "success",
				success: { actionEdits: actionEditsOf(rec) },
			});
		}

		if (method === "POST" && route === "/features") {
			const wanted = new Set(Array.isArray(b.actionTypeRids) ? b.actionTypeRids : []);
			const supportedFeatures = Object.fromEntries(
				allActionTypes().filter((def) => wanted.has(def.metadata.rid)).map((def) => [
					def.metadata.rid,
					{ tableEditApplyActionV2: { type: "supported", supported: { maxBatchSize: maxTableBatchSize } } },
				]),
			);
			return json({
				features: [],
				supportedFeatures,
				revertSupported: true,
				tableEditsSupported: Object.keys(supportedFeatures).length > 0,
			});
		}

		if (
			method === "POST" &&
			(route === "/types/load/all" || route.startsWith("/types/load/all/"))
		) {
			const defs = allActionTypes();
			return json({
				actionTypes: byRidMap(defs),
				actionTypeList: defs,
				nextPageToken: null,
			});
		}

		if (
			method === "POST" &&
			(route === "/types/load" ||
				route === "/types/load/versioned" ||
				route === "/types/loadFromOntology")
		) {
			const wanted: string[] = (b.actionTypeRids ??
				b.rids ??
				(b.versionedActionTypeRids ?? []).map(
					(v: { actionTypeRid?: string } | string) =>
						typeof v === "string" ? v : v?.actionTypeRid,
				)) as string[];
			const defs = allActionTypes().filter(
				(d) => !wanted.length || wanted.includes(d.metadata.rid),
			);
			return json({ actionTypes: byRidMap(defs) });
		}

		if (method === "PUT" && route === "/types/load/enriched/metadata") {
			const wanted: string[] = b.actionTypeRids ?? b.rids ?? [];
			const defs = allActionTypes().filter(
				(d) => !wanted.length || wanted.includes(d.metadata.rid),
			);
			return json({
				actionTypes: Object.fromEntries(
					defs.map((d) => [d.metadata.rid, d.metadata]),
				),
			});
		}

		return undefined;
};

export default svc;

type OutputMode = "DATASET" | "RESTRICTED_VIEW" | "STREAM";
type WritebackDatasetStatus = {
	type:
		| "upToDate"
		| "notIndexed"
		| "queueing"
		| "syncing"
		| "hydrating"
		| "failed";
	upToDate?: Record<string, never>;
	notIndexed?: Record<string, never>;
	queueing?: Record<string, never>;
	syncing?: Record<string, never>;
	hydrating?: Record<string, never>;
	failed?: { message?: string };
};
type WritebackDataset = {
	rid: string;
	objectType: string;
	outputMode: OutputMode;
	spec: {
		filter: {
			datasourceFilter: unknown;
			propertyFilter: unknown;
		};
		outputConfiguration?: unknown;
		updatePolicy?: unknown;
		schemaConfiguration: {
			columnNameType: string;
			columnNameOverrides: Record<string, string>;
		};
		patchesConfiguration: {
			lowLatencyUpdatesEnabled: boolean;
		};
	};
};
type WritebackState = {
	datasets: Record<string, WritebackDataset>;
	statuses: Record<string, WritebackDatasetStatus>;
	branches: Record<string, Record<string, WritebackDatasetStatus>>;
	unlinked: Record<string, boolean>;
};

const writebackState: WritebackState = (await kvGet<WritebackState>(
	"objects-writeback",
	"writeback",
)) ?? {
	datasets: {},
	statuses: {},
	branches: {},
	unlinked: {},
};
writebackState.datasets = bare(writebackState.datasets);
writebackState.statuses = bare(writebackState.statuses);
writebackState.unlinked = bare(writebackState.unlinked);
writebackState.branches = bare(writebackState.branches);
for (const key of Object.keys(writebackState.branches))
	writebackState.branches[key] = bare(writebackState.branches[key]);
const saveWritebackState = kvWriter(
	"objects-writeback",
	"writeback",
	() => writebackState,
);

const resolveEntity = (
	entityRef: string | undefined,
):
	| {
			rid: string;
			id: string;
			datasetRid: string;
			fields: Field[];
			datasourceRid: string;
	  }
	| undefined => {
	if (!entityRef) return undefined;
	const ot = typeById(entityRef);
	if (ot)
		return {
			rid: ot.rid,
			id: ot.id,
			datasetRid: ot.datasetRid,
			fields: ot.fields,
			datasourceRid: `ri.ontology.main.datasource.${ot.id}`,
		};
	const def = objectTypeDefs.find(
		(d) =>
			d.rid === entityRef || d.id === entityRef || d.datasetRid === entityRef,
	);
	if (def)
		return {
			rid: def.rid,
			id: def.id,
			datasetRid: def.datasetRid,
			fields: schemaOf(def.datasetRid)?.fields ?? [],
			datasourceRid: `ri.ontology.main.datasource.${def.id}`,
		};
	const link = linkTypeDefs.find(
		(l) => l.rid === entityRef || l.id === entityRef,
	);
	if (!link) return undefined;
	const fromSide =
		typeById(link.fromObjectType) ??
		objectTypeDefs.find(
			(d) => d.id === link.fromObjectType || d.rid === link.fromObjectType,
		);
	const toSide =
		typeById(link.toObjectType) ??
		objectTypeDefs.find(
			(d) => d.id === link.toObjectType || d.rid === link.toObjectType,
		);
	const pkField =
		schemaOf(fromSide?.datasetRid ?? "")?.fields.find(
			(f) => f.name === link.fromKey,
		) ??
		({
			name: link.fromKey,
			type: "STRING",
			nullable: false,
		} satisfies Field);
	const fkField =
		schemaOf(toSide?.datasetRid ?? "")?.fields.find(
			(f) => f.name === link.toKey,
		) ??
		({
			name: link.toKey,
			type: "STRING",
			nullable: false,
		} satisfies Field);
	return {
		rid: link.rid,
		id: link.id,
		datasetRid: toSide?.datasetRid ?? fromSide?.datasetRid ?? "",
		fields: [pkField, ...(fkField.name === pkField.name ? [] : [fkField])],
		datasourceRid: `ri.ontology.main.datasource.${link.id}`,
	};
};

const ensureSeededWriteback = () => {
	for (const ot of objectTypes()) {
		if (!ot.datasetRid) continue;
		const rid = ot.datasetRid;
		if (writebackState.unlinked[rid]) continue;
		if (!writebackState.datasets[rid]) {
			writebackState.datasets[rid] = {
				rid,
				objectType: ot.rid,
				outputMode: "DATASET",
				spec: {
					filter: {
						datasourceFilter: {
							type: "or",
							or: [
								{ type: "isOnlyDatasource", isOnlyDatasource: {} },
								{
									type: "hasRid",
									hasRid: `ri.ontology.main.datasource.${ot.id}`,
								},
							],
						},
						propertyFilter: { type: "and", and: [] },
					},
					outputConfiguration: {
						type: "existing",
						existing: { rid },
					},
					updatePolicy: { type: "always", always: {} },
					schemaConfiguration: {
						columnNameType: "DATASOURCE_COLUMN_NAME",
						columnNameOverrides: {},
					},
					patchesConfiguration: {
						lowLatencyUpdatesEnabled: true,
					},
				},
			};
		}
		writebackState.statuses[rid] ??= { type: "upToDate", upToDate: {} };
	}
};

const formatColumnName = (
	fieldName: string,
	entityId: string,
	columnNameType: string,
	overrides: Record<string, string>,
) => {
	const propRid = `ri.ontology.main.property.${entityId}.${fieldName}`;
	if (overrides[propRid]) return overrides[propRid];
	if (overrides[fieldName]) return overrides[fieldName];
	const camel = fieldName.replace(/_([a-z])/g, (_, ch: string) =>
		ch.toUpperCase(),
	);
	if (columnNameType === "PROPERTY_RID") return propRid;
	if (columnNameType === "API_NAME") return camel;
	if (columnNameType === "API_NAME_FORMATTED")
		return camel
			.replace(/([A-Z])/g, " $1")
			.replace(/^./, (ch) => ch.toUpperCase());
	return fieldName;
};

const columnMapOf = (wb: WritebackDataset) => {
	const entity = resolveEntity(wb.objectType);
	const fields = entity?.fields ?? schemaOf(wb.rid)?.fields ?? [];
	const entityId =
		entity?.id ?? wb.objectType.split(".").at(-1) ?? wb.objectType;
	const { columnNameType, columnNameOverrides } = wb.spec.schemaConfiguration;
	return Object.fromEntries(
		fields.map((f) => [
			`ri.ontology.main.property.${entityId}.${f.name}`,
			formatColumnName(
				f.name,
				entityId,
				columnNameType,
				columnNameOverrides ?? {},
			),
		]),
	);
};

const materializeDataset = (
	wb: WritebackDataset,
	parentRid?: string,
	name?: string,
	branchId = "master",
) => {
	const entity = resolveEntity(wb.objectType);
	const now = new Date().toISOString();
	const defaultParent =
		resources.find((r) => r.rid === entity?.datasetRid)?.parent ??
		resources.find(
			(r) => r.type === "compass-folder" || r.type === "compass-project",
		)?.rid ??
		null;
	const targetParent =
		parentRid && byRid(parentRid) ? parentRid : defaultParent;
	let resource = byRid(wb.rid);
	if (!resource) {
		const resName = name?.trim() || `${entity?.id ?? "object"}-writeback`;
		resource = {
			rid: wb.rid,
			name: resName,
			type: "dataset",
			parent: targetParent,
			createdBy: me.id,
			createdAt: now,
			updatedAt: now,
		};
		resources.push(resource);
	} else {
		resource.updatedAt = now;
	}
	if (!branches.some((b) => b.datasetRid === wb.rid && b.id === branchId)) {
		branches.push({
			datasetRid: wb.rid,
			id: branchId,
			rid: `ri.foundry.main.branch.${wb.rid.split(".").at(-1)}-${branchId}`,
			parentBranchId: branchId === "master" ? null : "master",
			createdAt: now,
		});
	}
	const fields = entity?.fields ?? [];
	const entityId =
		entity?.id ?? wb.objectType.split(".").at(-1) ?? wb.objectType;
	const { columnNameType, columnNameOverrides } = wb.spec.schemaConfiguration;
	const mappedFields: Field[] = fields.map((f) => ({
		...f,
		name: formatColumnName(
			f.name,
			entityId,
			columnNameType,
			columnNameOverrides ?? {},
		),
	}));
	if (mappedFields.length) {
		const existingSchema = schemas.find(
			(s) => s.datasetRid === wb.rid && s.branchId === branchId,
		);
		if (existingSchema) existingSchema.fields = mappedFields;
		else schemas.push({ datasetRid: wb.rid, branchId, fields: mappedFields });
	}
	const txnRid = `ri.foundry.main.transaction.${randomUUID()}`;
	transactions.push({
		rid: txnRid,
		datasetRid: wb.rid,
		branchId,
		type: "SNAPSHOT",
		status: "COMMITTED",
		startedAt: now,
		closedAt: now,
	});
	const sourceType = typeById(wb.objectType);
	const sourceRid = sourceType?.datasetRid;
	const upstream = sourceRid ? sourceOf(sourceRid) : undefined;
	const linkedAt = datasetSources.findIndex((s) => s.datasetRid === wb.rid);
	if (linkedAt >= 0) datasetSources.splice(linkedAt, 1);
	if (upstream) {
		const dialect = dialectOf(connectionOf(upstream.datasetRid));
		const from = upstream.tableRef
			? quoteTable(dialect, upstream.tableRef)
			: `(${upstream.query}) AS ${quoteIdent(dialect, "src")}`;
		const columns = fields.map(
			(f, i) =>
				`${quoteIdent(dialect, f.name)} AS ${quoteIdent(dialect, mappedFields[i].name)}`,
		);
		datasetSources.push({
			datasetRid: wb.rid,
			connectionRid: upstream.connectionRid,
			tableRef: null,
			query: `SELECT ${columns.join(", ")} FROM ${from}`,
		});
		invalidateDataset(wb.rid);
		return txnRid;
	}
	const sourceRows = sourceType ? rowsOf(sourceType) : [];
	const headers = mappedFields.map((f) => f.name);
	const content = stringifyCsv([
		headers,
		...sourceRows.map((row) => fields.map((f) => row[f.name] ?? "")),
	]);
	const existingFile = files.find(
		(f) =>
			f.datasetRid === wb.rid &&
			f.path === "spark/part-00000.csv" &&
			transactions.find((transaction) => transaction.rid === f.transactionRid)
				?.branchId === branchId,
	);
	if (existingFile) {
		existingFile.transactionRid = txnRid;
		existingFile.content = content;
		existingFile.sizeBytes = Buffer.byteLength(content);
	} else {
		files.push({
			datasetRid: wb.rid,
			transactionRid: txnRid,
			path: "spark/part-00000.csv",
			sizeBytes: Buffer.byteLength(content),
			content,
		});
	}
	return txnRid;
};

ensureSeededWriteback();
for (const wb of Object.values(writebackState.datasets)) {
	if (!byRid(wb.rid)) materializeDataset(wb);
}

const ownsWritebackOutput = (rid: string, wb?: WritebackDataset) =>
	rid.startsWith("ri.foundry.main.dataset.writeback-") ||
	wb?.outputMode === "RESTRICTED_VIEW";

export const isWritebackOutput = (rid: string) => {
	const wb = Object.hasOwn(writebackState.datasets, rid) ? writebackState.datasets[rid] : undefined;
	return Boolean(wb) && (ownsWritebackOutput(rid, wb) || !objectTypes().some((item) => item.datasetRid === rid));
};

const removeMatching = <T>(items: T[], matches: (item: T) => boolean) => {
	for (let index = items.length - 1; index >= 0; index--) {
		if (matches(items[index])) items.splice(index, 1);
	}
};

export const writebackDatasets: Service = {
	name: "writebackDatasets",
	prefix: "/objects-writeback/api",
	handle: async ({ path, method, body }) => {
		const rest = path.slice("/objects-writeback/api".length);
		if (!rest.startsWith("/writeback")) return undefined;
		ensureSeededWriteback();
		const sub = rest.slice("/writeback".length);

		if (method === "POST" && sub === "/batchGet") {
			const request = (await body()) ?? {};
			if (
				!Array.isArray(request.writebackDatasetRids) ||
				request.writebackDatasetRids.some(
					(rid: unknown) => typeof rid !== "string",
				)
			)
				return conjureErrorResponse("INVALID_ARGUMENT");
			const found: Record<string, WritebackDataset> = {};
			for (const rid of request.writebackDatasetRids as string[]) {
				const wb = writebackState.datasets[rid];
				if (wb) found[rid] = wb;
			}
			return json({ writebackDatasets: found });
		}

		if (method === "POST" && sub === "/datasets") {
			const request = (await body()) ?? {};
			if (typeof request.objectType !== "string" || !request.objectType) {
				return failure(
					400,
					"Default:InvalidArgument",
					"objectType is required",
				);
			}
			const entity = resolveEntity(request.objectType);
			if (entity?.datasetRid) await requireWrite(entity.datasetRid);
			const objectType = entity?.rid ?? request.objectType;
			const outCfg = (request.outputConfiguration ?? {}) as {
				type?: string;
				dataset?: { parentRid?: string; name?: string };
				restrictedView?: { parentRid?: string; name?: string };
				stream?: { parentRid?: string; name?: string };
				existing?: { rid?: string };
			};
			let rid: string;
			let outputMode: OutputMode = "DATASET";
			let parentRid: string | undefined;
			let name: string | undefined;
			if (outCfg.type === "existing" && outCfg.existing?.rid) {
				rid = outCfg.existing.rid;
				if (writebackState.datasets[rid]) {
					return failure(
						400,
						"ObjectsWriteback:WritebackDatasetAlreadyExists",
						`writeback dataset ${rid} already exists`,
					);
				}
			} else if (outCfg.type === "restrictedView") {
				outputMode = "RESTRICTED_VIEW";
				parentRid = outCfg.restrictedView?.parentRid;
				name = outCfg.restrictedView?.name;
				rid = `ri.gps.main.restricted-view.${randomUUID()}`;
			} else if (outCfg.type === "stream") {
				outputMode = "STREAM";
				parentRid = outCfg.stream?.parentRid;
				name = outCfg.stream?.name;
				rid = `ri.foundry.main.dataset.writeback-${randomUUID()}`;
			} else {
				outputMode = "DATASET";
				parentRid = outCfg.dataset?.parentRid;
				name = outCfg.dataset?.name;
				rid = `ri.foundry.main.dataset.writeback-${randomUUID()}`;
			}
			const wb: WritebackDataset = {
				rid,
				objectType,
				outputMode,
				spec: {
					filter: {
						datasourceFilter: request.filter?.datasourceFilter ?? {
							type: "or",
							or: [
								{ type: "isOnlyDatasource", isOnlyDatasource: {} },
								...(entity
									? [{ type: "hasRid", hasRid: entity.datasourceRid }]
									: []),
							],
						},
						propertyFilter: request.filter?.propertyFilter ?? {
							type: "and",
							and: [],
						},
					},
					outputConfiguration: request.outputConfiguration ?? {
						type: "dataset",
						dataset: { parentRid, name },
					},
					updatePolicy: request.updatePolicy ?? {
						type: "always",
						always: {},
					},
					schemaConfiguration: {
						columnNameType:
							request.schemaConfiguration?.columnNameType ??
							"API_NAME_FORMATTED",
						columnNameOverrides:
							request.schemaConfiguration?.columnNameOverrides ?? {},
					},
					patchesConfiguration: {
						lowLatencyUpdatesEnabled:
							request.patchesConfiguration?.lowLatencyUpdatesEnabled ?? true,
					},
				},
			};
			writebackState.datasets[rid] = wb;
			writebackState.statuses[rid] = { type: "upToDate", upToDate: {} };
			delete writebackState.unlinked[rid];
			materializeDataset(wb, parentRid, name);
			saveWritebackState();
			return json(wb);
		}

		if (
			method === "POST" &&
			sub.startsWith("/getExportPermissionsForObjectType/")
		) {
			const rawObjectType = decodeURIComponent(
				sub.slice("/getExportPermissionsForObjectType/".length),
			);
			const entity = resolveEntity(rawObjectType);
			const modes: OutputMode[] = ["DATASET", "RESTRICTED_VIEW", "STREAM"];
			const permittedOutputModes: Record<string, OutputMode[]> = {};
			if (entity) {
				permittedOutputModes[entity.datasourceRid] = modes;
				if (entity.datasetRid) permittedOutputModes[entity.datasetRid] = modes;
			}
			permittedOutputModes[`ri.ontology.main.datasource.${rawObjectType}`] =
				modes;
			return json({ permittedOutputModes });
		}

		if (method === "POST" && sub.startsWith("/getDatasetsForObjectType/")) {
			const rawObjectType = decodeURIComponent(
				sub.slice("/getDatasetsForObjectType/".length),
			);
			const request = (await body()) ?? {};
			const entity = resolveEntity(rawObjectType);
			const matching = Object.values(writebackState.datasets).filter(
				(wb) =>
					wb.objectType === rawObjectType ||
					(entity &&
						(wb.objectType === entity.rid || wb.objectType === entity.id)),
			);
			const offset = Math.max(
				0,
				Number(request.token ?? request.pageToken) || 0,
			);
			const pageSize = Math.min(
				500,
				Math.max(1, Number(request.pageSize) || 500),
			);
			return json({
				writebackDatasets: matching.slice(offset, offset + pageSize),
				nextPageToken:
					offset + pageSize < matching.length
						? String(offset + pageSize)
						: null,
			});
		}

		if (method === "POST" && sub === "/batchGetDatasetsForObjectTypes") {
			const request = (await body()) ?? {};
			const requested: string[] = Array.isArray(request.objectTypes)
				? request.objectTypes
				: [];
			const resolvedRids = new Set(
				requested.flatMap((ot) => {
					const entity = resolveEntity(ot);
					return entity ? [ot, entity.rid, entity.id] : [ot];
				}),
			);
			const matching = Object.values(writebackState.datasets).filter((wb) =>
				resolvedRids.has(wb.objectType),
			);
			const offset = Math.max(
				0,
				Number(request.token ?? request.pageToken) || 0,
			);
			const pageSize = Math.min(
				500,
				Math.max(1, Number(request.pageSize) || 500),
			);
			return json({
				writebackDatasets: matching.slice(offset, offset + pageSize),
				nextPageToken:
					offset + pageSize < matching.length
						? String(offset + pageSize)
						: null,
			});
		}

		if (method === "POST" && sub === "/status") {
			const request = (await body()) ?? {};
			if (
				!Array.isArray(request.writebackDatasets) ||
				request.writebackDatasets.some(
					(rid: unknown) => typeof rid !== "string",
				)
			) {
				return failure(
					400,
					"Default:InvalidArgument",
					"writebackDatasets must be an array of strings",
				);
			}
			const branchRid =
				typeof request.ontologyBranchRid === "string"
					? request.ontologyBranchRid
					: undefined;
			const statuses: Record<string, WritebackDatasetStatus> = {};
			for (const rid of request.writebackDatasets as string[]) {
				const branchStatus = branchRid
					? writebackState.branches[rid]?.[branchRid]
					: undefined;
				statuses[rid] =
					branchStatus ??
					writebackState.statuses[rid] ??
					(writebackState.datasets[rid]
						? { type: "upToDate", upToDate: {} }
						: { type: "notIndexed", notIndexed: {} });
			}
			return json({ statuses });
		}

		const branchMatch = /^\/datasets\/([^/]+)\/branch\/([^/]+)$/.exec(sub);
		if (method === "DELETE" && branchMatch) {
			const datasetRid = decodeURIComponent(branchMatch[1]);
			const branchRid = decodeURIComponent(branchMatch[2]);
			const statuses = writebackState.branches[datasetRid];
			if (!statuses || !Object.hasOwn(statuses, branchRid))
				return new Response(null, { status: 204 });
			delete statuses[branchRid];
			if (!Object.keys(statuses).length) delete writebackState.branches[datasetRid];
			if (branchRid !== "master" && ownsWritebackOutput(datasetRid, writebackState.datasets[datasetRid])) {
				const transactionRids = new Set(
					txnsOf(datasetRid)
						.filter((transaction) => transaction.branchId === branchRid)
						.map((transaction) => transaction.rid),
				);
				removeMatching(files, (file) => file.datasetRid === datasetRid && transactionRids.has(file.transactionRid));
				removeMatching(transactions, (transaction) => transactionRids.has(transaction.rid));
				removeMatching(schemas, (schema) => schema.datasetRid === datasetRid && schema.branchId === branchRid);
				removeMatching(branches, (branch) => branch.datasetRid === datasetRid && branch.id === branchRid);
				invalidateDataset(datasetRid);
			}
			await saveWritebackState();
			await flush();
			return new Response(null, { status: 204 });
		}

		const buildMatch = /^\/datasets\/([^/]+)\/build$/.exec(sub);
		if (method === "POST" && buildMatch) {
			const datasetRid = decodeURIComponent(buildMatch[1]);
			const wb = writebackState.datasets[datasetRid];
			if (!wb) {
				return failure(
					404,
					"Default:NotFound",
					`writeback dataset ${datasetRid} not found`,
				);
			}
			const request = (await body()) ?? {};
			const branchRid =
				typeof request.ontologyBranchRid === "string"
					? request.ontologyBranchRid
					: undefined;
			const status: WritebackDatasetStatus = {
				type: "upToDate",
				upToDate: {},
			};
			if (branchRid) {
				writebackState.branches[datasetRid] ??= bare();
				writebackState.branches[datasetRid][branchRid] = status;
			}
			writebackState.statuses[datasetRid] = status;
			const transactionRid = materializeDataset(
				wb,
				undefined,
				undefined,
				branchRid ?? "master",
			);
			saveWritebackState();
			return json({
				writebackDatasetRid: datasetRid,
				transactionRid,
				status,
			});
		}

		const colMatch =
			/^\/datasets\/([^/]+)\/transaction\/([^/]+)\/columnNames$/.exec(sub);
		if (method === "GET" && colMatch) {
			const datasetRid = decodeURIComponent(colMatch[1]);
			const wb = writebackState.datasets[datasetRid];
			if (!wb) {
				return failure(
					404,
					"Default:NotFound",
					`writeback dataset ${datasetRid} not found`,
				);
			}
			return json({ columnNames: columnMapOf(wb) });
		}

		const infoMatch = /^\/datasets\/([^/]+)\/transaction\/([^/]+)\/info$/.exec(
			sub,
		);
		if (method === "GET" && infoMatch) {
			const datasetRid = decodeURIComponent(infoMatch[1]);
			const transactionRid = decodeURIComponent(infoMatch[2]);
			const wb = writebackState.datasets[datasetRid];
			if (!wb) {
				return failure(
					404,
					"Default:NotFound",
					`writeback dataset ${datasetRid} not found`,
				);
			}
			if (!txnsOf(datasetRid).some((t) => t.rid === transactionRid))
				return failure(
					404,
					"Default:NotFound",
					`transaction ${transactionRid} not found on writeback dataset ${datasetRid}`,
				);
			return json({
				writebackDatasetRid: datasetRid,
				transactionRid,
				objectType: wb.objectType,
				status: writebackState.statuses[datasetRid] ?? {
					type: "upToDate",
					upToDate: {},
				},
				columnNames: columnMapOf(wb),
			});
		}

		const resDeleteMatch = /^\/resources\/([^/]+)$/.exec(sub);
		if (method === "DELETE" && resDeleteMatch) {
			const datasetRid = decodeURIComponent(resDeleteMatch[1]);
			const wb = writebackState.datasets[datasetRid];
			const ownsOutput = ownsWritebackOutput(datasetRid, wb);
			if (!Object.hasOwn(writebackState.datasets, datasetRid) && !ownsOutput)
				return new Response(null, { status: 204 });
			delete writebackState.datasets[datasetRid];
			delete writebackState.statuses[datasetRid];
			delete writebackState.branches[datasetRid];
			writebackState.unlinked[datasetRid] = true;
			if (ownsOutput) {
				removeMatching(resources, (resource) => resource.rid === datasetRid);
				removeMatching(files, (file) => file.datasetRid === datasetRid);
				removeMatching(transactions, (transaction) => transaction.datasetRid === datasetRid);
				removeMatching(schemas, (schema) => schema.datasetRid === datasetRid);
				removeMatching(branches, (branch) => branch.datasetRid === datasetRid);
				removeMatching(datasetSources, (source) => source.datasetRid === datasetRid);
				invalidateDataset(datasetRid);
			}
			await saveWritebackState();
			await flush();
			return new Response(null, { status: 204 });
		}

		const itemMatch = /^\/datasets\/([^/]+)$/.exec(sub);
		if (itemMatch) {
			const datasetRid = decodeURIComponent(itemMatch[1]);
			const wb = writebackState.datasets[datasetRid];
			if (method === "GET") {
				if (!wb) {
					return failure(
						404,
						"Default:NotFound",
						`writeback dataset ${datasetRid} not found`,
					);
				}
				return json(wb);
			}
			if (method === "PUT") {
				if (!wb) {
					return failure(
						404,
						"Default:NotFound",
						`writeback dataset ${datasetRid} not found`,
					);
				}
				const request = (await body()) ?? {};
				if (request.patchesConfiguration) {
					wb.spec.patchesConfiguration = {
						...wb.spec.patchesConfiguration,
						...request.patchesConfiguration,
					};
				}
				if (request.schemaConfiguration) {
					wb.spec.schemaConfiguration = {
						columnNameType:
							request.schemaConfiguration.columnNameType ??
							wb.spec.schemaConfiguration.columnNameType,
						columnNameOverrides:
							request.schemaConfiguration.columnNameOverrides ??
							wb.spec.schemaConfiguration.columnNameOverrides,
					};
				}
				if (request.filter) {
					wb.spec.filter = {
						datasourceFilter:
							request.filter.datasourceFilter ??
							wb.spec.filter.datasourceFilter,
						propertyFilter:
							request.filter.propertyFilter ?? wb.spec.filter.propertyFilter,
					};
				}
				writebackState.statuses[datasetRid] = {
					type: "upToDate",
					upToDate: {},
				};
				materializeDataset(wb);
				saveWritebackState();
				return json(wb);
			}
			if (method === "DELETE") {
				if (!wb) {
					return failure(
						404,
						"Default:NotFound",
						`writeback dataset ${datasetRid} not found`,
					);
				}
				delete writebackState.datasets[datasetRid];
				delete writebackState.statuses[datasetRid];
				delete writebackState.branches[datasetRid];
				writebackState.unlinked[datasetRid] = true;
				if (datasetRid.startsWith("ri.foundry.main.dataset.writeback-")) {
					const idx = resources.findIndex((r) => r.rid === datasetRid);
					if (idx !== -1) resources.splice(idx, 1);
				}
				saveWritebackState();
				return new Response(null, { status: 204 });
			}
		}

		return undefined;
	},
};
