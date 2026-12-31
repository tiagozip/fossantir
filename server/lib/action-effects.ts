import { currentUser } from "./current-user";
import { customActionTypes } from "./ontology-changes";
import { invokeWebhook, webhookInputNames } from "./webhook-runtime";

type Obj = Record<string, unknown>;

export type SideEffect =
	| {
			kind: "webhook";
			phase: "pre" | "post";
			webhookRid: string;
			status: "succeeded" | "failed";
			executionId?: string;
			error?: string;
	  }
	| {
			kind: "notification";
			recipient: string;
			status: "sent" | "unsupported";
			heading?: string;
	  };

type WebhookRef = { webhookRid?: string; inputMappings?: Record<string, unknown> };

const asObj = (value: unknown): Obj =>
	value && typeof value === "object" && !Array.isArray(value) ? (value as Obj) : {};

const unwrap = (value: unknown): unknown => {
	const inner = asObj(value);
	const tag = inner.type;
	if (typeof tag !== "string" || !(tag in inner)) return value;
	return inner[tag];
};

export const parametersById = (parameters: Obj | undefined) =>
	Object.fromEntries(
		Object.entries(parameters ?? {}).map(([key, value]) => [
			key.slice(key.lastIndexOf(".") + 1),
			unwrap(value),
		]),
	);

const definitionOf = (actionTypeRid: string) =>
	customActionTypes().find((def) => def.metadata?.rid === actionTypeRid);

const logicOf = (actionTypeRid: string) => asObj(definitionOf(actionTypeRid)?.actionTypeLogic);

const render = (template: unknown, values: Obj) =>
	String(template ?? "").replace(/\{\{\s*([A-Za-z0-9_-]+)\s*\}\}/g, (match, id: string) =>
		values[id] === undefined || values[id] === null ? "" : String(values[id]),
	);

const mappedInputs = (
	ref: WebhookRef,
	values: Obj,
	context: { actionRid?: string; actionTypeRid: string },
) => {
	const builtIns: Obj = { ...values, ...context, userId: currentUser().id };
	if (ref.inputMappings)
		return Object.fromEntries(
			Object.entries(ref.inputMappings).map(([input, mapping]) => {
				const tag = asObj(mapping).type;
				const body = asObj(asObj(mapping)[String(tag)]);
				if (tag === "parameter") return [input, values[String(body.parameterId)]];
				if (tag === "static") return [input, body.value];
				if (tag === "actionRid") return [input, context.actionRid];
				if (tag === "userId") return [input, currentUser().id];
				return [input, builtIns[input]];
			}),
		);
	const declared = webhookInputNames(String(ref.webhookRid));
	return Object.fromEntries(
		declared.filter((name) => name in builtIns).map((name) => [name, builtIns[name]]),
	);
};

const callWebhook = async (
	ref: WebhookRef,
	phase: "pre" | "post",
	values: Obj,
	context: { actionRid?: string; actionTypeRid: string },
): Promise<SideEffect> => {
	const webhookRid = String(ref.webhookRid ?? "");
	try {
		const execution = await invokeWebhook(webhookRid, mappedInputs(ref, values, context));
		return {
			kind: "webhook",
			phase,
			webhookRid,
			status: execution.status,
			executionId: execution.id,
			...(execution.error ? { error: execution.error } : {}),
		};
	} catch (error) {
		return {
			kind: "webhook",
			phase,
			webhookRid,
			status: "failed",
			error: error instanceof Error ? error.message : String(error),
		};
	}
};

export const runPreWritebackWebhook = async (
	actionTypeRid: string,
	parameters: Obj | undefined,
) => {
	const ref = asObj(asObj(logicOf(actionTypeRid).webhooks).synchronousPreWritebackWebhook);
	if (!ref.webhookRid) return undefined;
	return callWebhook(ref as WebhookRef, "pre", parametersById(parameters), { actionTypeRid });
};

const recipientsOf = (spec: unknown, values: Obj): string[] => {
	const tag = asObj(spec).type;
	const body = asObj(asObj(spec)[String(tag)]);
	if (tag === "parameter") {
		const value = values[String(body.parameterId)];
		return (Array.isArray(value) ? value : [value]).filter(Boolean).map(String);
	}
	if (tag === "static") return ((body.userIds ?? []) as unknown[]).map(String);
	return [currentUser().id];
};

const sendNotifications = async (
	notifications: unknown[],
	values: Obj,
	context: { actionRid: string; actionTypeRid: string },
) => {
	const { addNotification } = await import("../services/notifications");
	const effects: SideEffect[] = [];
	for (const entry of notifications) {
		const body = asObj(asObj(entry).body);
		const recipients = recipientsOf(asObj(entry).toRecipients, values);
		if (body.type !== "templateNotification") {
			for (const recipient of recipients)
				effects.push({ kind: "notification", recipient, status: "unsupported" });
			continue;
		}
		const template = asObj(body.templateNotification);
		const short = asObj(asObj(template.shortBody).basic);
		const email = asObj(asObj(template.emailBody).basic);
		const heading = render(short.heading ?? email.subject ?? "Action applied", values);
		const content = render(short.content ?? email.body ?? "", values);
		const link = asObj(((short.links ?? []) as unknown[])[0]);
		for (const recipient of recipients) {
			await addNotification(recipient, "actions:action-triggered", {
				shortHeading: heading,
				shortContent: content,
				...(link.url ? { shortLinkUrl: render(link.url, values) } : {}),
				...(link.label ? { shortLinkMessage: render(link.label, values) } : {}),
				actionRid: context.actionRid,
				actionTypeRid: context.actionTypeRid,
			});
			effects.push({ kind: "notification", recipient, status: "sent", heading });
		}
	}
	return effects;
};

export const runPostWritebackEffects = async (record: {
	actionRid: string;
	actionTypeRid: string;
	parameters: Obj;
}) => {
	const logic = logicOf(record.actionTypeRid);
	const values = parametersById(record.parameters);
	const context = { actionRid: record.actionRid, actionTypeRid: record.actionTypeRid };
	const hooks = (asObj(logic.webhooks).asynchronousPostWritebackWebhooks ?? []) as WebhookRef[];
	const effects: SideEffect[] = [];
	for (const ref of hooks) effects.push(await callWebhook(ref, "post", values, context));
	effects.push(
		...(await sendNotifications((logic.notifications ?? []) as unknown[], values, context)),
	);
	return effects;
};

export const hasPostWritebackEffects = (actionTypeRid: string) => {
	const logic = logicOf(actionTypeRid);
	return (
		((asObj(logic.webhooks).asynchronousPostWritebackWebhooks ?? []) as unknown[]).length > 0 ||
		((logic.notifications ?? []) as unknown[]).length > 0
	);
};
