import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { authorize, READ, WRITE } from "../lib/access";
import { currentUser } from "../lib/current-user";
import { persistentMap } from "../lib/persistent-state";
import { consumeRateLimit, rateLimitResponse } from "../lib/rate-limit";
import { byRid, me } from "../lib/store";
import { appendRecords, latestStream } from "../lib/streams";
import { type Ctx, json, type Service } from "../router";

type RecordValue = Record<string, unknown> & {
	rid: string;
	createdBy: string;
	createdAt: string;
	updatedAt: string;
	secret?: string;
};

type Delivery = {
	at: string;
	status: "delivered" | "rejected";
	reason?: string;
	accepted: number;
	partitionId?: number;
	startOffset?: number;
	endOffset?: number;
};

const { map: records, save } = await persistentMap<string, RecordValue>(
	"inbound-message-listener",
	"targets",
);
const prefix = "/inbound-message-listener/api";
const MAX_DELIVERIES = 50;
const deliveries = new Map<string, Delivery[]>();

const fail = (status: number, errorCode: string, errorName: string) =>
	json({ errorCode, errorName }, { status });

const targetNotFound = (rid: string) =>
	json(
		{
			errorCode: "NOT_FOUND",
			errorName: "InboundMessageListenerService:TargetNotFound",
			parameters: { rid },
		},
		{ status: 404 },
	);

const newSecret = () => randomBytes(32).toString("hex");

const permitted = async (record: RecordValue, operation: string) => {
	const user = currentUser();
	if (user.isAdmin || record.createdBy === user.id) return true;
	const datasetRid = record.datasetRid;
	if (typeof datasetRid !== "string") return false;
	return (await authorize(datasetRid, operation)).allowed;
};

const readable = async () => {
	const out: RecordValue[] = [];
	for (const record of records.values()) if (await permitted(record, READ)) out.push(record);
	return out;
};

const visible = (record: RecordValue) =>
	Object.fromEntries(Object.entries(record).filter(([key]) => key !== "secret"));

const logDelivery = (rid: string, entry: Delivery) => {
	deliveries.set(rid, [...(deliveries.get(rid) ?? []), entry].slice(-MAX_DELIVERIES));
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const parseJson = (text: string): unknown => {
	try {
		return JSON.parse(text);
	} catch {
		return undefined;
	}
};

const allRecords = (values: unknown[]): values is Record<string, unknown>[] =>
	values.length > 0 && values.every(isRecord);

const parseRecords = async (
	req: Request,
	raw: string,
): Promise<Record<string, unknown>[] | undefined> => {
	const type = req.headers.get("content-type") ?? "";
	if (type.includes("ndjson") || type.includes("jsonl")) {
		const values = raw
			.split("\n")
			.map((line) => line.trim())
			.filter(Boolean)
			.map(parseJson);
		return allRecords(values) ? values : undefined;
	}
	if (type.includes("x-www-form-urlencoded") || type.includes("multipart/form-data")) {
		const form = await new Response(raw, {
			headers: { "content-type": type },
		}).formData();
		const entries = await Promise.all(
			[...form.entries()].map(async ([key, value]) => [
				key,
				typeof value === "string" ? value : await value.text(),
			]),
		);
		return [Object.fromEntries(entries)];
	}
	const parsed = parseJson(raw);
	if (Array.isArray(parsed)) return allRecords(parsed) ? parsed : undefined;
	return isRecord(parsed) ? [parsed] : undefined;
};

const safeEqual = (left: string, right: string) => {
	const a = Buffer.from(left);
	const b = Buffer.from(right);
	return a.length === b.length && timingSafeEqual(a, b);
};

const signatureOf = (secret: string, raw: string) =>
	`sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`;

const authorized = (req: Request, secret: string | undefined, raw: string) => {
	if (!secret) return false;
	const token = req.headers.get("x-inbound-token");
	if (token && safeEqual(token, secret)) return true;
	const signature = req.headers.get("x-inbound-signature");
	if (!signature) return false;
	const provided = signature.startsWith("sha256=")
		? signature
		: `sha256=${signature}`;
	return safeEqual(provided, signatureOf(secret, raw));
};

const receive = async (ctx: Ctx, rid: string) => {
	const target = records.get(rid);
	if (!target) return targetNotFound(rid);
	const forwarded = ctx.req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
	const decision = consumeRateLimit(
		"external",
		`inbound:${rid}:${forwarded || "local"}`,
	);
	if (!decision.allowed)
		return rateLimitResponse(decision, "inbound message rate limit exceeded");

	const raw = await ctx.req.text();
	const now = new Date().toISOString();
	if (!authorized(ctx.req, target.secret, raw)) {
		logDelivery(rid, { at: now, status: "rejected", reason: "unauthorized", accepted: 0 });
		return fail(401, "UNAUTHENTICATED", "InboundMessageListenerService:InvalidCredentials");
	}
	const values = await parseRecords(ctx.req, raw);
	if (!values) {
		logDelivery(rid, { at: now, status: "rejected", reason: "invalid body", accepted: 0 });
		return fail(400, "INVALID_ARGUMENT", "InboundMessageListenerService:InvalidBody");
	}
	const stream =
		typeof target.datasetRid === "string"
			? latestStream(
					target.datasetRid,
					typeof target.branch === "string" ? target.branch : "master",
				)
			: undefined;
	if (!stream) {
		logDelivery(rid, { at: now, status: "rejected", reason: "no destination", accepted: 0 });
		return fail(404, "NOT_FOUND", "InboundMessageListenerService:DestinationNotFound");
	}
	if (!stream.isActive) {
		logDelivery(rid, { at: now, status: "rejected", reason: "destination inactive", accepted: 0 });
		return fail(409, "CONFLICT", "InboundMessageListenerService:DestinationInactive");
	}
	const written = appendRecords(stream.viewRid, 0, values);
	const result = {
		targetRid: rid,
		viewRid: stream.viewRid,
		accepted: written.length,
		partitionId: 0,
		startOffset: written[0]?.offset,
		endOffset: written.at(-1)?.offset,
		deliveredAt: now,
	};
	logDelivery(rid, {
		at: now,
		status: "delivered",
		accepted: result.accepted,
		partitionId: 0,
		startOffset: result.startOffset,
		endOffset: result.endOffset,
	});
	return json(result);
};

export default {
	name: "inbound-message-listener",
	prefix,
	async handle(ctx: Ctx) {
		const path = ctx.path.slice(prefix.length);
		const receiveMatch = path.match(/^\/targets\/([^/]+)\/messages$/);
		if (receiveMatch && ctx.method === "POST")
			return receive(ctx, decodeURIComponent(receiveMatch[1]));
		const deliveriesMatch = path.match(/^\/targets\/([^/]+)\/deliveries$/);
		if (deliveriesMatch && ctx.method === "GET") {
			const rid = decodeURIComponent(deliveriesMatch[1]);
			const target = records.get(rid);
			if (!target || !(await permitted(target, READ))) return targetNotFound(rid);
			return json({ values: deliveries.get(rid) ?? [], nextPageToken: null });
		}
		if (path === "/targets" && ctx.method === "GET") {
			return json({ values: (await readable()).map(visible), nextPageToken: null });
		}
		const match = path.match(/^\/targets\/([^/]+)$/);
		if (path !== "/targets" && !match) return undefined;
		if (!["GET", "POST", "PUT", "DELETE"].includes(ctx.method))
			return undefined;
		if (!match && ctx.method !== "POST") return undefined;
		if (match && ctx.method === "POST") return undefined;
		const rid = match ? decodeURIComponent(match[1]) : undefined;
		const existing = rid ? records.get(rid) : undefined;
		if (rid && !existing) return targetNotFound(rid);
		if (
			rid &&
			existing &&
			!(await permitted(existing, ctx.method === "GET" ? READ : WRITE))
		)
			return targetNotFound(rid);
		if (existing && ctx.method === "GET") return json(visible(existing));
		if (ctx.method === "DELETE" && rid) {
			records.delete(rid);
			deliveries.delete(rid);
			save();
			return new Response(null, { status: 204 });
		}
		const body = await ctx.body();
		if (!body || typeof body !== "object" || Array.isArray(body)) {
			return json(
				{
					errorCode: "INVALID_ARGUMENT",
					errorName: "InboundMessageListenerService:InvalidRequest",
				},
				{ status: 400 },
			);
		}
		const parentRid = body.parentRid ?? existing?.parentRid;
		if (
			parentRid !== undefined &&
			(typeof parentRid !== "string" || !byRid(parentRid))
		) {
			return json(
				{
					errorCode: "NOT_FOUND",
					errorName: "InboundMessageListenerService:ParentNotFound",
				},
				{ status: 404 },
			);
		}
		const destination = body.datasetRid ?? existing?.datasetRid;
		if (destination !== undefined) {
			if (typeof destination !== "string")
				return json(
					{
						errorCode: "INVALID_ARGUMENT",
						errorName: "InboundMessageListenerService:InvalidRequest",
					},
					{ status: 400 },
				);
			if (!(await authorize(destination, WRITE)).allowed)
				return json(
					{
						errorCode: "PERMISSION_DENIED",
						errorName: "Default:PermissionDenied",
						parameters: { datasetRid: destination },
					},
					{ status: 403 },
				);
		}
		const now = new Date().toISOString();
		const record: RecordValue = {
			...existing,
			...body,
			rid:
				rid ?? `ri.inbound-message-listener.main.target.${crypto.randomUUID()}`,
			secret: existing?.secret ?? newSecret(),
			createdBy: existing?.createdBy ?? me.id,
			createdAt: existing?.createdAt ?? now,
			updatedAt: now,
		};
		records.set(record.rid, record);
		save();
		return json(ctx.method === "POST" ? record : visible(record));
	},
} satisfies Service;
