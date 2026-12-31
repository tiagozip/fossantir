import type { Ctx, Service } from "../router";
import { withEditOrigin } from "./object-changes";
import type { Affected } from "./monitor-runtime";
import { stageMonitorAction } from "./staged-actions";

type Doc = Record<string, any>;

export type EffectRun = {
	effectId: string;
	effectType: string;
	subscriber: Doc | null;
	status: "SUCCEEDED" | "FAILED" | "SKIPPED";
	startedAt: string;
	completedAt: string;
	executions: { input: Doc; output?: unknown; error?: string }[];
	error?: string;
};

export type EffectContext = {
	monitorRid: string;
	eventId: string;
	monitorName: string;
	metadata: Doc;
	affected: Affected[];
	records?: Doc[];
	failureMessage?: string;
};

const services: Record<string, () => Promise<Service>> = {
	actions: async () => (await import("../services/objects-writeback")).default,
	functions: async () => (await import("../services/function-executor")).default,
	agents: async () => (await import("../services/agent-engine")).default,
};

const call = async (
	service: keyof typeof services,
	method: string,
	path: string,
	payload: unknown,
) => {
	const svc = await services[service]();
	const url = new URL(`http://localhost${path}`);
	const response = await svc.handle({
		path: url.pathname,
		url,
		method,
		req: new Request(url, { method, body: JSON.stringify(payload) }),
		body: async () => payload,
	} satisfies Ctx);
	if (!response) return { status: 404, data: undefined };
	const text = await response.text();
	let data: Doc | undefined;
	try {
		data = text ? JSON.parse(text) : undefined;
	} catch {
		data = undefined;
	}
	return { status: response.status, data };
};

const objectRidParts = (rid: string) => {
	const match = rid.match(/^ri\.phonograph2-objects\.main\.object\.([^.]+)\.(.+)$/);
	return match
		? { objectTypeId: match[1], primaryKey: decodeURIComponent(match[2]) }
		: undefined;
};

const typeIdOf = (typeRid: unknown) =>
	typeof typeRid === "string"
		? typeRid.slice(typeRid.lastIndexOf(".") + 1)
		: undefined;

const propertyName = (propertyRid: unknown) =>
	typeof propertyRid === "string"
		? propertyRid.slice(propertyRid.lastIndexOf(".") + 1)
		: "";

const plain = (value: unknown, depth = 0): unknown => {
	if (value === null || typeof value !== "object" || depth > 4) return value;
	if (Array.isArray(value)) return value.map((item) => plain(item, depth + 1));
	const doc = value as Doc;
	if (typeof doc.type === "string" && doc.type in doc)
		return plain(doc[doc.type], depth + 1);
	if ("value" in doc && Object.keys(doc).length === 1)
		return plain(doc.value, depth + 1);
	return value;
};

const matchesType = (item: Affected, typeRids: unknown) => {
	const list = (Array.isArray(typeRids) ? typeRids : [typeRids]).filter(
		(rid): rid is string => typeof rid === "string" && rid !== "",
	);
	if (!list.length) return true;
	return list.some(
		(rid) => rid === item.objectTypeRid || typeIdOf(rid) === typeIdOf(item.objectTypeRid),
	);
};

const relativeTimestamp = (body: Doc) => {
	const amount = Number(body?.value ?? body?.amount ?? 0);
	const unit = String(body?.unit ?? body?.timeUnit ?? "SECONDS").toUpperCase();
	const factor: Record<string, number> = {
		MILLISECONDS: 1,
		SECONDS: 1_000,
		MINUTES: 60_000,
		HOURS: 3_600_000,
		DAYS: 86_400_000,
		WEEKS: 604_800_000,
	};
	return new Date(Date.now() + amount * (factor[unit] ?? 1_000)).toISOString();
};

type Scope = {
	object?: Affected;
	objects: Affected[];
	previous?: Doc | null;
	current?: Doc | null;
	record?: Doc;
	userId: string;
};

const resolveInput = (
	input: Doc | undefined,
	context: EffectContext,
	scope: Scope,
): unknown => {
	if (!input || typeof input !== "object") return input;
	const type = input.type as string;
	const body = input[type];
	switch (type) {
		case "staticValue":
		case "string":
			return plain(body);
		case "affectedObject":
		case "affectedInterface":
			return scope.object?.objectRid ?? scope.objects[0]?.objectRid ?? null;
		case "affectedObjects":
		case "affectedInterfaces":
			return scope.objects
				.filter((item) => type === "affectedInterfaces" || matchesType(item, body?.objectTypeRids))
				.map((item) => item.objectRid);
		case "object":
			return body;
		case "objectReference":
			return body?.objectTypeId && body?.objectPrimaryKey
				? {
						objectTypeId: body.objectTypeId,
						primaryKey: plain(body.objectPrimaryKey),
					}
				: body;
		case "objectReferenceList":
			return (body?.objectList ?? []).map((item: Doc) => ({
				objectTypeId: item.objectTypeId,
				primaryKey: plain(item.objectPrimaryKey),
			}));
		case "objectSetRid":
		case "versionedObjectSetRid":
			return body;
		case "previousProperty":
		case "currentProperty": {
			const reference = body?.propertyReference ?? body;
			const name = propertyName(reference?.propertyTypeRid ?? reference?.propertyRid);
			const row = type === "previousProperty" ? scope.previous : scope.current;
			return row?.[name] ?? null;
		}
		case "currentUser":
			return scope.userId;
		case "relativeTimestamp":
			return relativeTimestamp(body ?? {});
		case "failureMessage":
			return context.failureMessage ?? "";
		case "eventId":
			return context.eventId;
		case "monitorRid":
			return context.monitorRid;
		case "streamColumn":
			return scope.record?.[body?.columnName] ?? null;
		case "struct":
			return Object.fromEntries(
				Object.entries((body?.entries ?? body ?? {}) as Doc).map(([key, value]) => [
					key,
					resolveInput(value as Doc, context, scope),
				]),
			);
		case "list":
			return ((body?.values ?? body ?? []) as Doc[]).map((value) =>
				resolveInput(value, context, scope),
			);
		default:
			return plain(input);
	}
};

const resolveInputs = (
	inputs: Doc | undefined,
	context: EffectContext,
	scope: Scope,
) =>
	Object.fromEntries(
		Object.entries(inputs ?? {}).map(([key, value]) => [
			key,
			resolveInput(value as Doc, context, scope),
		]),
	);

const usesSingleObject = (inputs: Doc | undefined) =>
	Object.values(inputs ?? {}).some((value) =>
		["affectedObject", "affectedInterface", "previousProperty", "currentProperty"].includes(
			(value as Doc)?.type,
		),
	);

const scopesOf = async (
	inputs: Doc | undefined,
	executionMode: Doc | undefined,
	context: EffectContext,
	userId: string,
	rows: (rids: string[]) => Promise<Map<string, Doc>>,
	previous: Map<string, Doc | null>,
): Promise<Scope[]> => {
	if (context.records?.length)
		return context.records.map((record) => ({ record, objects: [], userId }));
	const mode = executionMode?.type;
	const perObject =
		mode === "perObject" || (mode !== "perBatchOfObjects" && usesSingleObject(inputs));
	if (!perObject || !context.affected.length)
		return [{ objects: context.affected, userId }];
	const current = await rows(context.affected.map((item) => item.objectRid));
	return context.affected.map((object) => ({
		object,
		objects: [object],
		previous: previous.get(object.objectRid) ?? null,
		current: current.get(object.objectRid) ?? null,
		userId,
	}));
};

const runAction = async (body: Doc, resolved: Doc) => {
	const parameters: Doc = { ...resolved };
	const objectParameter = Object.entries(parameters).find(
		([, value]) => typeof value === "string" && objectRidParts(value),
	);
	if (objectParameter && !("objectRid" in parameters))
		parameters.objectRid = objectParameter[1];
	const response = await call("actions", "POST", "/actions/api/actionsV2", {
		actionTypeRid: body.actionTypeRid,
		parameters,
	});
	if (response.status >= 400)
		throw new Error(
			String(
				response.data?.parameters?.message ??
					response.data?.errorName ??
					`action failed with ${response.status}`,
			),
		);
	return { actionRid: response.data?.outcome?.success?.actionRid ?? response.data?.actionRid };
};

const functionLocatorOf = (locator: Doc | undefined) => {
	const body = locator?.publishedFunctionLocator ?? locator?.functionLocator ?? locator;
	const rid = body?.functionRid ?? body?.rid;
	const rawVersion = body?.functionVersion ?? body?.version;
	return {
		rid: typeof rid === "string" ? rid : undefined,
		version: typeof rawVersion === "string" ? rawVersion : undefined,
	};
};

const runFunction = async (locator: Doc | undefined, parameters: Doc) => {
	const { rid, version } = functionLocatorOf(locator);
	if (!rid) throw new Error("the effect has no function locator");
	let resolvedVersion = version;
	if (!resolvedVersion) {
		const { functionVersionsOf } = await import("../services/function-registry");
		resolvedVersion = functionVersionsOf(rid)?.at(-1) ?? "0.0.0";
	}
	const response = await call(
		"functions",
		"POST",
		`/function-executor/api/functions/${encodeURIComponent(rid)}/versions/${encodeURIComponent(resolvedVersion)}/executeUntyped`,
		{ parameters },
	);
	if (response.status >= 400)
		throw new Error(String(response.data?.errorName ?? `function failed with ${response.status}`));
	const result = response.data?.executionResult;
	if (result?.type === "failed")
		throw new Error(
			String(
				result.failed?.runtimeError?.message ??
					result.failed?.type ??
					"function execution failed",
			),
		);
	return result?.success?.returnValue ?? null;
};

const runLegacyLogic = async (locator: Doc, parameters: Doc) => {
	const { findLogicFunction } = await import("../services/eddie");
	const { executeLogic } = await import("../services/_logic-execution");
	const logicRid = locator.logicRid ?? locator.id?.logicRid;
	const functionId = locator.logicFunctionId ?? locator.functionId ?? locator.id?.logicFunctionId;
	const fn = findLogicFunction(String(logicRid ?? ""), String(functionId ?? ""), locator.version);
	if (!fn) throw new Error(`logic function ${functionId} not found in ${logicRid}`);
	const inputs = Object.fromEntries(
		Object.entries(parameters).map(([key, value]) => [
			key,
			{
				type: "string",
				string: {
					value:
						value === null || value === undefined
							? ""
							: typeof value === "string"
								? value
								: JSON.stringify(value),
				},
			},
		]),
	);
	const result = await executeLogic(fn, inputs);
	if (result.type !== "success") throw new Error("logic execution failed");
	return result.success.returnValue ?? null;
};

const runLogic = async (body: Doc, parameters: Doc) => {
	const locator = body.locator ?? body.functionLocator ?? {};
	if (locator.type === "legacyLogicLocator" || locator.logicRid)
		return runLegacyLogic(locator.legacyLogicLocator ?? locator, parameters);
	return runFunction(locator, parameters);
};

const textOf = (value: unknown, parameters: Doc) => {
	if (typeof value !== "string") return "";
	return value.replace(/\{\{\s*([^}\s]+)\s*\}\}/g, (_, key) => {
		const found = parameters[key];
		return found === undefined || found === null
			? ""
			: typeof found === "string"
				? found
				: JSON.stringify(found);
	});
};

const renderingOf = (metadata: Doc, effectId: string) =>
	metadata.renderingV2?.[effectId]?.triggerEffectsRendering?.notificationEffectRendering ??
	metadata.rendering?.triggerEffectsRendering?.notificationEffectRendering;

const renderingContent = (rendering: Doc | undefined): Doc =>
	rendering?.plainText?.content ?? rendering?.plainText ?? rendering?.content ?? {};

const recipientsOf = async (
	metadata: Doc,
	effectId: string,
	subscriber: Doc | null,
) => {
	const principals: { type: string; id: string }[] = [];
	const add = (value: Doc | undefined) => {
		if (value?.type === "user" && value.user?.userId)
			principals.push({ type: "user", id: value.user.userId });
		if (value?.type === "group" && value.group?.groupId)
			principals.push({ type: "group", id: value.group.groupId });
	};
	add(subscriber?.subscriberType);
	for (const recipient of metadata.scopedTokenEffects?.sideEffects?.recipientsV2?.[effectId] ?? [])
		add(recipient?.staticRecipient);
	const users = new Set<string>();
	const groups = principals.filter((item) => item.type === "group");
	for (const item of principals) if (item.type === "user") users.add(item.id);
	if (groups.length) {
		const { listGroups } = await import("./accounts");
		const all = await listGroups().catch(() => []);
		for (const group of groups)
			for (const member of all.find((value) => value.id === group.id)?.members ?? [])
				users.add(member);
	}
	return [...users];
};

const runNotification = async (
	effectId: string,
	body: Doc,
	context: EffectContext,
	subscriber: Doc | null,
	scope: Scope,
) => {
	const rendering = renderingOf(context.metadata, effectId) ?? body.rendering ?? body.content;
	const content = renderingContent(rendering);
	let parameters = resolveInputs(content.inputs, context, scope);
	let heading = content.shortContent?.heading;
	let message = content.shortContent?.message;
	if (rendering?.type === "functionRendering" || rendering?.functionRendering) {
		const fn = rendering.functionRendering ?? rendering;
		const output = await runFunction(
			fn.functionLocator,
			resolveInputs(fn.functionInputs, context, scope),
		);
		const rendered = (plain(output) ?? {}) as Doc;
		heading = rendered.heading ?? rendered.subject ?? context.monitorName;
		message = rendered.message ?? rendered.body ?? (typeof rendered === "string" ? rendered : "");
		parameters = {};
	}
	const users = await recipientsOf(context.metadata, effectId, subscriber);
	const { addNotification } = await import("../services/notifications");
	const shortContent = {
		heading: textOf(heading, parameters) || context.monitorName,
		message:
			textOf(message, parameters) ||
			`${scope.objects.length || context.records?.length || 0} affected`,
		uris: scope.object
			? [
					{
						label: "Open object",
						urlTarget: { type: "rid", rid: scope.object.objectRid },
					},
				]
			: [],
	};
	const args = {
		monitor: { rid: context.monitorRid },
		monitorHistoryId: context.eventId,
		customRendering: { shortContent },
		...shortContent,
	};
	for (const userId of users)
		await addNotification(
			userId,
			"object-sentinel:monitor-triggered-v3",
			args as never,
		);
	return { recipients: users };
};

const runAgent = async (body: Doc, context: EffectContext, scope: Scope) => {
	const session = body.sessionType ?? {};
	const locator = body.agentDefinitionLocator ?? {};
	if (session.type === "sendEvents") {
		const target = resolveInput(session.sendEvents?.sessionId, context, scope);
		const sessionId = typeof target === "string" ? target : String(target ?? "");
		const sent = [];
		for (const event of session.sendEvents?.events ?? []) {
			const response = await call(
				"agents",
				"POST",
				`/agent-engine/api/sessions/${encodeURIComponent(sessionId)}/event/async`,
				{
					event: {
						type: event.sessionEventType ?? event.eventType,
						payload: resolveInput(event.value, context, scope) ?? {},
					},
				},
			);
			if (response.status >= 400) throw new Error(`agent session ${sessionId} not found`);
			sent.push(response.data);
		}
		return { sessionId, events: sent.length };
	}
	const create = session.createSession ?? {};
	const response = await call("agents", "POST", "/agent-engine/api/sessions", {
		idempotencyKey: `${context.eventId}:${scope.object?.objectRid ?? scope.record?.offset ?? "all"}`,
		agentLocator: locator,
		callerRid: context.monitorRid,
		arguments: resolveInputs(create.inputs, context, scope),
	});
	if (response.status >= 400) throw new Error("agent session could not be created");
	return { sessionId: response.data?.id };
};

const dependencyOf = (body: Doc) =>
	body?.executionSettings?.triggerDependencyDefinition?.dependencyDefinitions?.[0];

type Planned = {
	effectId: string;
	effect: Doc;
	subscriber: Doc | null;
};

const plannedEffects = (metadata: Doc): Planned[] => {
	const planned: Planned[] = [];
	const seen = new Set<string>();
	const push = (effects: Doc | undefined, subscriber: Doc | null) => {
		for (const [effectId, effect] of Object.entries(effects ?? {})) {
			if (!effect || typeof effect !== "object") continue;
			const key = `${effectId}:${JSON.stringify(subscriber?.subscriberType ?? null)}`;
			if (seen.has(key)) continue;
			seen.add(key);
			planned.push({ effectId, effect: effect as Doc, subscriber });
		}
	};
	for (const subscriber of (metadata.subscribers ?? []) as Doc[])
		push(subscriber?.triggerEffects, subscriber);
	push(metadata.scopedTokenEffects?.sideEffects?.triggerEffects, null);
	return planned;
};

export const hasEffects = (metadata: Doc) => plannedEffects(metadata).length > 0;

export const runEffects = async (
	context: EffectContext,
	options: {
		rows: (rids: string[]) => Promise<Map<string, Doc>>;
		previous: Map<string, Doc | null>;
		userId: string;
	},
): Promise<EffectRun[]> => {
	const planned = plannedEffects(context.metadata);
	const runs: EffectRun[] = [];
	const byId = new Map<string, EffectRun>();
	const execute = async (item: Planned, failure?: string): Promise<EffectRun> => {
		const type = String(item.effect.type ?? "");
		const body = (item.effect[type] ?? {}) as Doc;
		const run: EffectRun = {
			effectId: item.effectId,
			effectType: type,
			subscriber: item.subscriber?.subscriberType ?? null,
			status: "SUCCEEDED",
			startedAt: new Date().toISOString(),
			completedAt: "",
			executions: [],
		};
		const scoped = { ...context, failureMessage: failure ?? context.failureMessage };
		const inputs =
			type === "action"
				? body.actionInputs
				: type === "logic"
					? body.logicInputs
					: type === "function"
						? body.functionInputs
						: type === "agent"
							? body.sessionType?.createSession?.inputs
							: undefined;
		try {
			const rendering =
				type === "notification"
					? context.metadata.renderingV2?.[item.effectId]?.triggerEffectsRendering
					: undefined;
			const notificationContent = renderingContent(
				renderingOf(context.metadata, item.effectId),
			);
			const scopes = await scopesOf(
				type === "notification" ? notificationContent.inputs : inputs,
				type === "notification" ? rendering?.executionMode : body.executionMode,
				scoped,
				options.userId,
				options.rows,
				options.previous,
			);
			for (const scope of scopes) {
				const input = resolveInputs(inputs, scoped, scope);
				try {
					const output = await withEditOrigin(context.monitorRid, () =>
						type === "action"
							? runAction(body, input)
							: type === "function"
								? runFunction(body.functionLocator, input)
								: type === "logic"
									? runLogic(body, input).then(async (result) => {
									const action = body.onSuccess;
									if (!body.review || typeof action?.actionTypeRid !== "string") return result;
									const id = await stageMonitorAction(context.monitorRid, {
										rid: action.actionTypeRid,
										monitorEventId: context.eventId,
										fromEffect: item.effectId,
										triggeredBy: { type: "objects", objects: scope.objects.map((object) => object.objectRid) },
										parameters: resolveInputs(action.actionInputs, scoped, scope),
									});
									return { result, actionInReviewId: id };
								})
									: type === "agent"
										? runAgent(body, scoped, scope)
										: type === "notification"
											? runNotification(item.effectId, body, scoped, item.subscriber, scope)
											: Promise.reject(new Error(`unsupported effect type ${type}`)),
					);
					run.executions.push({ input, output });
				} catch (error) {
					run.status = "FAILED";
					run.executions.push({ input, error: String((error as Error)?.message ?? error) });
				}
			}
		} catch (error) {
			run.status = "FAILED";
			run.error = String((error as Error)?.message ?? error);
		}
		if (run.status === "FAILED" && !run.error)
			run.error = run.executions.find((entry) => entry.error)?.error;
		run.completedAt = new Date().toISOString();
		return run;
	};
	const dependents = planned.filter((item) => {
		const type = String(item.effect.type ?? "");
		const dependency = dependencyOf(item.effect[type]);
		return dependency && dependency.dependency?.type === "triggerOnFailureThreshold";
	});
	const independent = planned.filter((item) => !dependents.includes(item));
	for (const item of independent) {
		const run = await execute(item);
		runs.push(run);
		byId.set(item.effectId, run);
	}
	for (const item of dependents) {
		const type = String(item.effect.type ?? "");
		const parent = byId.get(dependencyOf(item.effect[type])?.effectId);
		if (parent?.status !== "FAILED") {
			const now = new Date().toISOString();
			runs.push({
				effectId: item.effectId,
				effectType: type,
				subscriber: item.subscriber?.subscriberType ?? null,
				status: "SKIPPED",
				startedAt: now,
				completedAt: now,
				executions: [],
			});
			continue;
		}
		runs.push(await execute(item, parent.error));
	}
	return runs;
};

export const effectsResultOf = (runs: EffectRun[]) => {
	if (runs.some((run) => run.status === "FAILED"))
		return {
			type: "someEffectsFailed",
			someEffectsFailed: {
				failedEffectIds: runs.filter((run) => run.status === "FAILED").map((run) => run.effectId),
			},
		};
	if (runs.some((run) => run.status === "SKIPPED"))
		return {
			type: "someEffectsSkipped",
			someEffectsSkipped: {
				skippedEffectIds: runs.filter((run) => run.status === "SKIPPED").map((run) => run.effectId),
			},
		};
	return { type: "allEffectsSucceeded", allEffectsSucceeded: {} };
};
