import { assertAccess, READ, WRITE } from "../lib/access";
import { conjureErrorResponse, resourceNotFound } from "../lib/conjure";
import { json, type Service } from "../router";
import { submissionCriteriaFor } from "./actions";
import objectsWriteback, {
	actions,
	allActionTypes,
	entryEdit,
} from "./objects-writeback";

const prefix = "/api/v2/ontologies";
const writebackPrefix = "/actions/api";
const maxBatch = 20;

type Params = Record<string, unknown>;
type Kind = "create" | "modify" | "delete";
type ActionDef = ReturnType<typeof allActionTypes>[number];
type Described = {
	def: ActionDef;
	kind: Kind;
	typeId: string;
	parameterIds: string[];
	objectParameters: Map<string, string>;
	toEntry: (params: Params) => Params;
};
type Mode = "VALIDATE_ONLY" | "VALIDATE_AND_EXECUTE";
type Failure = { parameter?: string; reason: string; message: string };
type Criterion = Awaited<ReturnType<typeof submissionCriteriaFor>>[number];
type RecordedEdit = {
	kind: Kind;
	pk: string;
	type: { id: string; primaryKey: string; fields: { name: string; type: string }[] };
};

const ruleKinds = {
	addObjectRule: "create",
	modifyObjectRule: "modify",
	deleteObjectRule: "delete",
} as const;

const numericTypes = ["INTEGER", "LONG", "SHORT", "DOUBLE", "FLOAT", "DECIMAL"];

const objectRidOf = (typeId: string, pk: string) =>
	`ri.phonograph2-objects.main.object.${typeId}.${encodeURIComponent(pk)}`;

const plainKey = (value: unknown) =>
	typeof value === "string" && !value.startsWith("ri.")
		? value
		: typeof value === "number"
			? String(value)
			: undefined;

const withObjectRids = (
	params: Params,
	objectParameters: Map<string, string>,
): Params =>
	Object.fromEntries(
		Object.entries(params).map(([id, value]) => {
			const typeId = objectParameters.get(id);
			const pk = typeId ? plainKey(value) : undefined;
			return [id, typeId && pk !== undefined ? objectRidOf(typeId, pk) : value];
		}),
	);

const describe = (def: ActionDef): Described | undefined => {
	const rid = def.metadata.rid;
	const parameterIds = Object.values(
		(def.metadata.parameters ?? {}) as Record<string, { id: string }>,
	).map((parameter) => parameter.id);
	const builtin =
		/^ri\.actions\.main\.action-type\.(create|modify|delete)-(.+)$/.exec(rid);
	if (builtin) {
		const typeId = builtin[2];
		const objectParameters = new Map(
			parameterIds.includes("objectRid") ? [["objectRid", typeId]] : [],
		);
		return {
			def,
			kind: builtin[1] as Kind,
			typeId,
			parameterIds,
			objectParameters,
			toEntry: (params) => withObjectRids(params, objectParameters),
		};
	}
	const logic = (
		def as {
			actionTypeLogic?: { logic?: { rules?: { type: string }[] } };
		}
	).actionTypeLogic?.logic;
	const rule = logic?.rules?.find((item) => item.type in ruleKinds);
	if (!rule) return undefined;
	const inner = (rule as unknown as Record<string, unknown>)[rule.type] as {
		objectTypeId?: string;
		propertyValues?: Record<string, { parameterId?: string }>;
		objectToModify?: string;
		objectToDelete?: string;
	};
	if (!inner?.objectTypeId) return undefined;
	const target = inner.objectToModify ?? inner.objectToDelete;
	const objectParameters = new Map<string, string>(
		target ? [[target, inner.objectTypeId]] : [],
	);
	return {
		def,
		kind: ruleKinds[rule.type as keyof typeof ruleKinds],
		typeId: inner.objectTypeId,
		parameterIds,
		objectParameters,
		toEntry: (params) => {
			const rids = withObjectRids(params, objectParameters);
			const values: Params = Object.fromEntries(
				Object.entries(inner.propertyValues ?? {}).flatMap(([property, ref]) =>
					ref?.parameterId && ref.parameterId in rids
						? [[property, rids[ref.parameterId]]]
						: [],
				),
			);
			if (target && target in rids) values.objectRid = rids[target];
			return values;
		},
	};
};

const lookup = (action: string) => {
	const wanted = decodeURIComponent(action);
	const def = allActionTypes().find(
		(candidate) =>
			candidate.metadata.apiName === wanted || candidate.metadata.rid === wanted,
	);
	return def ? describe(def) : undefined;
};

const propertyParameter = (described: Described, property: string) => {
	if (described.kind === "create" || described.kind === "modify") {
		if (described.parameterIds.includes(property)) return property;
	}
	const logic = (
		described.def as {
			actionTypeLogic?: { logic?: { rules?: { type: string }[] } };
		}
	).actionTypeLogic?.logic;
	const rule = logic?.rules?.find((item) => item.type in ruleKinds);
	const inner = rule
		? ((rule as unknown as Record<string, unknown>)[rule.type] as {
				propertyValues?: Record<string, { parameterId?: string }>;
			})
		: undefined;
	return inner?.propertyValues?.[property]?.parameterId;
};

const failureOf = (
	described: Described,
	reason: string,
	message: string,
): Failure => {
	const objectParameter = [...described.objectParameters.keys()][0];
	if (/^object .* not found$|^an object is required$/.test(message))
		return { parameter: objectParameter, reason, message };
	const property =
		/^an object with (\S+) /.exec(message)?.[1] ?? message.split(" ")[0];
	const parameter = propertyParameter(described, property);
	return { parameter, reason, message };
};

const check = (described: Described, params: Params): Failure[] => {
	for (const id of requiredParameters(described))
		if (params[id] === undefined || params[id] === null || params[id] === "")
			return [{ parameter: id, reason: "invalid", message: `${id} is required` }];
	const unknown = Object.keys(params).filter(
		(id) => !described.parameterIds.includes(id),
	);
	if (unknown.length)
		return unknown.map((id) => ({
			parameter: id,
			reason: "invalid",
			message: `unknown parameter ${id}`,
		}));
	const checked = entryEdit(
		described.typeId,
		described.kind,
		described.toEntry(params),
		true,
	);
	if (checked.ok) return [];
	return checked.problems.map((message) =>
		failureOf(described, checked.reason, message),
	);
};

const evaluateAll = async (described: Described, params: Params) => {
	const failures = check(described, params);
	const criteria = await submissionCriteriaFor(described.def.metadata.rid, params);
	for (const criterion of criteria)
		if (criterion.result === "INVALID")
			failures.push({
				reason: "criteria",
				message: criterion.configuredFailureMessage ?? `${criterion.ruleId} failed`,
			});
	return { failures, criteria };
};

const requiredParameters = (described: Described) => {
	const definitions = (described.def.metadata.parameters ?? {}) as Record<
		string,
		{ id: string; required?: boolean }
	>;
	return new Set(
		Object.values(definitions)
			.filter((parameter) => parameter.required && !(described.kind === "modify" && /^ri\.actions\.main\.action-type\.modify-/.test(described.def.metadata.rid) && parameter.id !== "objectRid"))
			.map((parameter) => parameter.id),
	);
};

const validationOf = (
	described: Described,
	params: Params,
	failures: Failure[],
	criteria: Criterion[] = [],
) => {
	const required = requiredParameters(described);
	const ids = [...new Set([...described.parameterIds, ...Object.keys(params)])];
	return {
		result: failures.length ? "INVALID" : "VALID",
		submissionCriteria: criteria.map(({ result, configuredFailureMessage }) => ({
			result,
			...(configuredFailureMessage ? { configuredFailureMessage } : {}),
		})),
		parameters: Object.fromEntries(
			ids.flatMap((id) => {
				const bad = failures.filter((failure) => failure.parameter === id);
				if (!(id in params) && !bad.length) return [];
				return [
					[
						id,
						{
							result: bad.length ? "INVALID" : "VALID",
							evaluatedConstraints: [],
							required: required.has(id),
						},
					],
				];
			}),
		),
	};
};

const typedKey = (edit: RecordedEdit) => {
	const field = edit.type.fields.find(
		(candidate) => candidate.name === edit.type.primaryKey,
	);
	return field && numericTypes.includes(field.type) && edit.pk !== ""
		? Number(edit.pk)
		: edit.pk;
};

const wantsEdits = (mode: string | undefined) =>
	mode === "ALL" || mode === "ALL_V2_WITH_DELETIONS";

const editsOf = (actionRids: string[]) => {
	const recorded = actionRids.flatMap(
		(rid) => (actions.get(rid)?.edits ?? []) as RecordedEdit[],
	);
	const names = {
		create: "addObject",
		modify: "modifyObject",
		delete: "deleteObject",
	} as const;
	const count = (kind: Kind) =>
		recorded.filter((edit) => edit.kind === kind).length;
	return {
		type: "edits",
		edits: recorded.map((edit) => ({
			type: names[edit.kind],
			primaryKey: typedKey(edit),
			objectType: edit.type.id,
		})),
		addedObjectCount: count("create"),
		modifiedObjectsCount: count("modify"),
		deletedObjectsCount: count("delete"),
		addedLinksCount: 0,
		deletedLinksCount: 0,
		editedObjectTypes: [...new Set(recorded.map((edit) => edit.type.id))],
	};
};

const actionNotFound = (action: string) =>
	resourceNotFound("ActionNotFound", { action: decodeURIComponent(action) });

const rejection = (described: Described, failures: Failure[]) => {
	const missing = failures.find((failure) => failure.reason === "notFound");
	if (missing)
		return conjureErrorResponse("NOT_FOUND", "ParameterObjectNotFound", {
			objectType: described.typeId,
			parameterId: missing.parameter ?? "",
		});
	return conjureErrorResponse("INVALID_ARGUMENT", "ActionValidationFailed", {
		actionType: described.def.metadata.apiName,
		problems: failures.map((failure) => failure.message),
	});
};

const invoke = async (path: string, body: unknown) => {
	const response = await objectsWriteback.handle({
		path: `${writebackPrefix}${path}`,
		method: "POST",
		url: new URL(`http://localhost${writebackPrefix}${path}`),
		req: new Request(`http://localhost${writebackPrefix}${path}`, {
			method: "POST",
		}),
		body: async () => body,
	});
	return response as Response;
};

const modeOf = (options: { mode?: string } | undefined): Mode =>
	options?.mode === "VALIDATE_ONLY" ? "VALIDATE_ONLY" : "VALIDATE_AND_EXECUTE";

const paramsOf = (body: { parameters?: unknown } | undefined): Params => {
	const parameters = body?.parameters;
	return parameters && typeof parameters === "object" && !Array.isArray(parameters)
		? (parameters as Params)
		: {};
};

const applyOne = async (
	described: Described,
	body: { parameters?: unknown; options?: { mode?: string; returnEdits?: string } },
) => {
	const params = paramsOf(body);
	const { failures, criteria } = await evaluateAll(described, params);
	const validation = validationOf(described, params, failures, criteria);
	if (modeOf(body.options) === "VALIDATE_ONLY") return json({ validation });
	if (failures.length) return rejection(described, failures);
	const response = await invoke("/actions", {
		actionTypeRid: described.def.metadata.rid,
		parameters: withObjectRids(params, described.objectParameters),
	});
	const result = await response.json();
	if (!response.ok || !result.actionRid)
		return rejection(described, [
			{
				reason: "invalid",
				message: result?.parameters?.message ?? "the action could not be applied",
			},
		]);
	return json(
		wantsEdits(body.options?.returnEdits)
			? { validation, edits: editsOf([result.actionRid]) }
			: { validation },
	);
};

const applyBatch = async (
	described: Described,
	body: {
		requests?: { parameters?: unknown }[];
		options?: { returnEdits?: string };
	},
) => {
	const requests = body.requests;
	if (!Array.isArray(requests) || !requests.length)
		return conjureErrorResponse("INVALID_ARGUMENT", "InvalidArgument", {
			message: "requests must be a nonempty array",
		});
	if (requests.length > maxBatch)
		return conjureErrorResponse("INVALID_ARGUMENT", "BatchRequestSizeExceededLimit", {
			maximumBatchSize: maxBatch,
			providedBatchSize: requests.length,
		});
	for (const request of requests) {
		const { failures } = await evaluateAll(described, paramsOf(request));
		if (failures.length) return rejection(described, failures);
	}
	const response = await invoke("/actions/apply/table-edit", {
		actions: requests.map((request) => ({
			request: {
				actionTypeRid: described.def.metadata.rid,
				parameters: withObjectRids(paramsOf(request), described.objectParameters),
			},
		})),
	});
	const result = await response.json();
	if (!response.ok)
		return rejection(described, [
			{
				reason: "invalid",
				message: result?.parameters?.message ?? "the batch could not be applied",
			},
		]);
	const rids = (result.responses as { actionRid: string }[]).map(
		(entry) => entry.actionRid,
	);
	return json(wantsEdits(body.options?.returnEdits) ? { edits: editsOf(rids) } : {});
};

const validate = async (
	described: Described,
	body: { parameters?: unknown },
) => {
	const params = paramsOf(body);
	const { failures, criteria } = await evaluateAll(described, params);
	return json(validationOf(described, params, failures, criteria));
};

const routes = new RegExp(
	`^${prefix}/([^/]+)/actions/([^/]+)/(apply|applyBatch|validate)$`,
);

const service: Service = {
	name: "ontology-v2-actions",
	prefix: `${prefix}`,
	async handle({ path, method, body }) {
		const match = routes.exec(path);
		if (!match || method !== "POST") return undefined;
		const described = lookup(match[2]);
		if (!described) return actionNotFound(match[2]);
		const request = (await body()) ?? {};
		const executes = match[3] === "applyBatch" || (match[3] === "apply" && modeOf(request.options) === "VALIDATE_AND_EXECUTE");
		await assertAccess(`ri.ontology.main.object-type.${described.typeId}`, executes ? WRITE : READ);
		await assertAccess(described.def.metadata.rid, executes ? WRITE : READ);
		if (match[3] === "apply") return applyOne(described, request);
		if (match[3] === "applyBatch") return applyBatch(described, request);
		return validate(described, request);
	},
};

export const ontologyV2ActionsService = service;
