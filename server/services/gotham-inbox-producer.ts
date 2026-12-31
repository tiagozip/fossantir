import { createHash } from "node:crypto";
import { pg } from "../db";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";

const PREFIX = "/api/gotham/v1/inbox/messages";
const PRODUCERS = "External Inbox Alert Producers";
const REALM = "fossantir";
const FORMATS = ["UNFORMATTED", "PREFORMATTED", "MARKDOWN"] as const;
const MARKING = /^[A-Z0-9][A-Z0-9 _/-]{0,63}$/;

type Format = (typeof FORMATS)[number];
type Parsed = { sender: string; title: string; body?: { value: string; formatStyle: Format }; markings: string[]; groups: { id: string; name: string }[] };

const error = (status: number, errorCode: string, errorName: string, parameters: Record<string, unknown> = {}) =>
	json({ errorCode, errorName, errorInstanceId: crypto.randomUUID(), parameters }, { status });

const invalid = (index: number, field: string, reason: string) => error(400, "INVALID_ARGUMENT", "Inbox:InvalidSendMessageRequest", { messageIndex: index, field, reason });

const text = (value: unknown) => (value && typeof value === "object" && typeof (value as { value?: unknown }).value === "string" ? (value as { value: string }).value : undefined);

const isProducer = async (userId: string) =>
	((await pg`select 1 from group_members m join groups g on g.id = m.group_id where lower(g.name) = lower(${PRODUCERS}) and m.user_id::text = ${userId} limit 1`) as unknown[]).length > 0;

const findGroup = async (name: string) => {
	const [row] = (await pg`select id::text, name from groups where lower(name) = lower(${name})`) as { id: string; name: string }[];
	return row;
};

const parse = async (raw: unknown, index: number): Promise<Parsed | Response> => {
	if (!raw || typeof raw !== "object") return invalid(index, "message", "expected an object");
	const m = raw as Record<string, unknown>;
	const sender = (m.sender as { displayName?: unknown } | undefined)?.displayName;
	if (typeof sender !== "string" || !sender.trim()) return invalid(index, "sender.displayName", "required");
	const title = text(m.title);
	if (!title?.trim()) return invalid(index, "title.value", "required");
	let body: Parsed["body"];
	if (m.body !== undefined && m.body !== null) {
		const value = text(m.body);
		const formatStyle = (m.body as { formatStyle?: unknown }).formatStyle;
		if (value === undefined) return invalid(index, "body.value", "required");
		if (!FORMATS.includes(formatStyle as Format)) return invalid(index, "body.formatStyle", `expected one of ${FORMATS.join(", ")}`);
		body = { value, formatStyle: formatStyle as Format };
	}
	const security = m.security as { portionMarkings?: unknown } | undefined;
	if (!security || typeof security !== "object") return invalid(index, "security", "required");
	const markings = security.portionMarkings ?? [];
	if (!Array.isArray(markings) || markings.some((x) => typeof x !== "string" || !MARKING.test(x))) return invalid(index, "security.portionMarkings", "expected uppercase marking names");
	const recipients = m.groupRecipients ?? [];
	if (!Array.isArray(recipients) || !recipients.length) return invalid(index, "groupRecipients", "at least one recipient group is required");
	const groups: Parsed["groups"] = [];
	for (const recipient of recipients) {
		const name = (recipient as { name?: unknown } | null)?.name;
		const realm = (recipient as { realm?: unknown } | null)?.realm;
		if (typeof name !== "string" || !name.trim()) return invalid(index, "groupRecipients.name", "required");
		if (realm !== undefined && realm !== null && realm !== REALM) return invalid(index, "groupRecipients.realm", `unknown realm ${String(realm)}`);
		const group = await findGroup(name);
		if (!group) return invalid(index, "groupRecipients.name", `unknown group ${name}`);
		if (!groups.some((g) => g.id === group.id)) groups.push(group);
	}
	return { sender: sender.trim(), title: title.trim(), body, markings: [...new Set(markings as string[])], groups };
};

const sourceIdOf = (producer: string, m: Parsed) => {
	const hex = createHash("sha256")
		.update(JSON.stringify([producer, m.sender, m.title, m.body ?? null, m.markings, m.groups.map((g) => g.id).sort()]))
		.digest("hex");
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${((Number.parseInt(hex[16], 16) & 3) | 8).toString(16)}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
};

const send = async (messages: Parsed[], producer: string) => {
	const responses: { sourceId: string }[] = [];
	const failures: { sourceId: string; reason: "CONFLICTING_SOURCE_ID" | "UNKNOWN" }[] = [];
	for (const m of messages) {
		const sourceId = sourceIdOf(producer, m);
		const [existing] = (await pg`select 1 from gotham_items where kind = 'inboxmessages' and data->>'sourceId' = ${sourceId} limit 1`) as unknown[];
		if (existing || responses.some((r) => r.sourceId === sourceId)) {
			failures.push({ sourceId, reason: "CONFLICTING_SOURCE_ID" });
			continue;
		}
		const recipients = (await pg`select distinct u.id::text from group_members gm join users u on u.id = gm.user_id where gm.group_id::text in ${pg(m.groups.map((g) => g.id))} and u.status = 'active'`) as { id: string }[];
		const at = new Date().toISOString();
		for (const r of recipients) {
			const data = { key: `external:${sourceId}`, sourceId, alertType: "external", title: m.title, detail: m.body?.value ?? "", formatStyle: m.body?.formatStyle ?? "UNFORMATTED", markings: m.markings, from: m.sender, feed: m.sender, app: "Inbox", at, href: "", recipients: m.groups.map((g) => g.name) };
			await pg`insert into gotham_items (kind, id, data, created_by, updated_by) values ('inboxmessages', ${`${sourceId}:${r.id}`}, ${data}, ${r.id}, ${producer}) on conflict do nothing`;
		}
		responses.push({ sourceId });
	}
	return { responses, failures };
};

export default {
	name: "gotham-inbox-producer",
	prefix: PREFIX,
	handle: async ({ path, method, url, body }) => {
		if (path !== PREFIX) return error(404, "NOT_FOUND", "Default:NotFound");
		if (method !== "POST") return error(405, "INVALID_ARGUMENT", "Default:InvalidArgument");
		if (url.searchParams.get("preview") !== "true") return error(400, "INVALID_ARGUMENT", "ApiFeaturePreviewUsageOnly");
		const me = currentUser();
		if (!(await isProducer(me.id))) return error(403, "PERMISSION_DENIED", "Inbox:SendMessagesPermissionDenied", { requiredGroup: PRODUCERS });
		const request = await body().catch(() => undefined);
		const raw = request?.messages ?? [];
		if (!Array.isArray(raw)) return invalid(-1, "messages", "expected a list");
		const parsed: Parsed[] = [];
		for (const [index, m] of raw.entries()) {
			const result = await parse(m, index);
			if (result instanceof Response) return result;
			parsed.push(result);
		}
		return json(await send(parsed, me.id));
	},
} satisfies Service;
