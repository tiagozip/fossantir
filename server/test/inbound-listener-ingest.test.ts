import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { fallbackUser } from "../lib/current-user";
import { setRateLimitOverride } from "../lib/rate-limit";
import { readRecords, registerStream } from "../lib/streams";
import type { Ctx } from "../router";
import service from "../services/inbound-message-listener";

type Target = { rid: string; secret?: string; [key: string]: unknown };

const prefix = "/inbound-message-listener/api";
const suffix = crypto.randomUUID().slice(0, 8);
const datasetRid = `ri.foundry.main.dataset.inbound_${suffix}`;
const viewRid = `ri.foundry.main.view.inbound_${suffix}`;
const closedDatasetRid = `ri.foundry.main.dataset.inbound_closed_${suffix}`;
const closedViewRid = `ri.foundry.main.view.inbound_closed_${suffix}`;
const createdAt = new Date().toISOString();
const created: string[] = [];

const send = async (
	method: string,
	path: string,
	init: { body?: string; headers?: Record<string, string> } = {},
) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers: init.headers,
		body: init.body,
	});
	const ctx: Ctx = {
		req,
		url,
		path,
		method,
		body: async () => JSON.parse(init.body ?? "{}"),
	};
	return service.handle(ctx);
};

const createTarget = async (fields: Record<string, unknown>) => {
	const res = await send("POST", `${prefix}/targets`, {
		body: JSON.stringify(fields),
		headers: { "content-type": "application/json" },
	});
	const body = (await res?.json()) as Target;
	created.push(body.rid);
	return body;
};

const sign = (secret: string, raw: string) =>
	`sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`;

const stored = (view: string) =>
	readRecords(view, 0, 0, 1000).map((item) => item.value);

const ingest = (
	rid: string,
	raw: string,
	headers: Record<string, string>,
) => send("POST", `${prefix}/targets/${rid}/messages`, { body: raw, headers });

let target: Target;

beforeAll(async () => {
	registerStream({
		datasetRid,
		branch: "master",
		viewRid,
		createdBy: fallbackUser.id,
		createdAt,
		isActive: true,
		settings: {},
	});
	registerStream({
		datasetRid: closedDatasetRid,
		branch: "master",
		viewRid: closedViewRid,
		createdBy: fallbackUser.id,
		createdAt,
		isActive: false,
		settings: {},
	});
	target = await createTarget({
		name: `ingest-${suffix}`,
		datasetRid,
		branch: "master",
	});
});

afterAll(async () => {
	setRateLimitOverride("external", null);
	for (const rid of created) await send("DELETE", `${prefix}/targets/${rid}`);
});

describe("inbound listener ingest", () => {
	test("creation returns a secret that reads never expose", async () => {
		expect(target.secret).toMatch(/^[0-9a-f]{64}$/);
		const res = await send("GET", `${prefix}/targets/${target.rid}`);
		const body = (await res?.json()) as Target;
		expect(body.rid).toBe(target.rid);
		expect(body.secret).toBeUndefined();
	});

	test("JSON array with a valid token lands in the destination stream", async () => {
		const raw = JSON.stringify([{ sensor: "a", temp: 21 }, { sensor: "b", temp: 22 }]);
		const res = await ingest(target.rid, raw, {
			"content-type": "application/json",
			"x-inbound-token": target.secret ?? "",
		});
		expect(res?.status).toBe(200);
		const result = (await res?.json()) as Record<string, unknown>;
		expect(result.accepted).toBe(2);
		expect(result.viewRid).toBe(viewRid);
		expect(result.startOffset).toBe(0);
		expect(result.endOffset).toBe(1);
		expect(stored(viewRid)).toEqual([
			{ sensor: "a", temp: 21 },
			{ sensor: "b", temp: 22 },
		]);
	});

	test("NDJSON with a valid HMAC signature is appended after existing records", async () => {
		const raw = '{"sensor":"c","temp":23}\n\n{"sensor":"d","temp":24}\n';
		const res = await ingest(target.rid, raw, {
			"content-type": "application/x-ndjson",
			"x-inbound-signature": sign(target.secret ?? "", raw),
		});
		expect(res?.status).toBe(200);
		const result = (await res?.json()) as Record<string, unknown>;
		expect(result.accepted).toBe(2);
		expect(result.startOffset).toBe(2);
		expect(stored(viewRid).at(-1)).toEqual({ sensor: "d", temp: 24 });
		expect(stored(viewRid)).toHaveLength(4);
	});

	test("form body is appended as one string-valued record", async () => {
		const raw = "sensor=e&temp=25";
		const res = await ingest(target.rid, raw, {
			"content-type": "application/x-www-form-urlencoded",
			"x-inbound-token": target.secret ?? "",
		});
		expect(res?.status).toBe(200);
		expect(stored(viewRid).at(-1)).toEqual({ sensor: "e", temp: "25" });
	});

	test("bad signatures and wrong tokens are rejected without writing", async () => {
		const before = stored(viewRid).length;
		const raw = '{"sensor":"forged"}';
		const badSig = await ingest(target.rid, raw, {
			"content-type": "application/json",
			"x-inbound-signature": sign("not-the-secret", raw),
		});
		expect(badSig?.status).toBe(401);
		const badToken = await ingest(target.rid, raw, {
			"content-type": "application/json",
			"x-inbound-token": "nope",
		});
		expect(badToken?.status).toBe(401);
		const anonymous = await ingest(target.rid, raw, {
			"content-type": "application/json",
		});
		expect(anonymous?.status).toBe(401);
		expect(((await badSig?.json()) as Record<string, unknown>).errorName).toBe(
			"InboundMessageListenerService:InvalidCredentials",
		);
		expect(stored(viewRid)).toHaveLength(before);
	});

	test("malformed bodies are rejected with a 400", async () => {
		for (const raw of ["{not json", "[]", "3", '[{"a":1}, 2]']) {
			const res = await ingest(target.rid, raw, {
				"content-type": "application/json",
				"x-inbound-token": target.secret ?? "",
			});
			expect(res?.status).toBe(400);
		}
	});

	test("messages over the external rate limit get a 429 and are not written", async () => {
		const limited = await createTarget({ name: `limited-${suffix}`, datasetRid, branch: "master" });
		setRateLimitOverride("external", { limit: 2, windowMs: 60_000 });
		const headers = {
			"content-type": "application/json",
			"x-inbound-token": limited.secret ?? "",
			"x-forwarded-for": `203.0.113.${Math.floor(Math.random() * 200) + 1}`,
		};
		const statuses = [];
		for (let i = 0; i < 3; i++) {
			const res = await ingest(limited.rid, `{"n":${i}}`, headers);
			statuses.push(res?.status);
		}
		expect(statuses).toEqual([200, 200, 429]);
		const last = await ingest(limited.rid, '{"n":9}', headers);
		expect(last?.headers.get("retry-after")).not.toBeNull();
		expect(stored(viewRid).some((value) => value.n === 9)).toBe(false);
		setRateLimitOverride("external", null);
	});

	test("delivery log records outcomes and stays bounded", async () => {
		setRateLimitOverride("external", { limit: 1000, windowMs: 60_000 });
		const bounded = await createTarget({ name: `bounded-${suffix}`, datasetRid, branch: "master" });
		const headers = {
			"content-type": "application/json",
			"x-forwarded-for": "198.51.100.7",
		};
		await ingest(bounded.rid, '{"ok":1}', { ...headers, "x-inbound-token": bounded.secret ?? "" });
		for (let i = 0; i < 55; i++) await ingest(bounded.rid, "{}", headers);
		const res = await send("GET", `${prefix}/targets/${bounded.rid}/deliveries`);
		const log = (await res?.json()) as { values: Array<Record<string, unknown>> };
		expect(log.values).toHaveLength(50);
		expect(log.values.every((entry) => entry.status === "rejected")).toBe(true);
		expect(log.values.at(-1)?.reason).toBe("unauthorized");
		setRateLimitOverride("external", null);
	});

	test("a target without a destination or with a closed stream is refused", async () => {
		const orphan = await createTarget({ name: `orphan-${suffix}` });
		const missing = await ingest(orphan.rid, '{"a":1}', {
			"content-type": "application/json",
			"x-inbound-token": orphan.secret ?? "",
		});
		expect(missing?.status).toBe(404);
		const closed = await createTarget({ name: `closed-${suffix}`, datasetRid: closedDatasetRid });
		const inactive = await ingest(closed.rid, '{"a":1}', {
			"content-type": "application/json",
			"x-inbound-token": closed.secret ?? "",
		});
		expect(inactive?.status).toBe(409);
		expect(readRecords(closedViewRid, 0, 0, 10)).toHaveLength(0);
	});

	test("deleting a target stops its receive route and log", async () => {
		const gone = await createTarget({ name: `gone-${suffix}`, datasetRid, branch: "master" });
		await send("DELETE", `${prefix}/targets/${gone.rid}`);
		const res = await ingest(gone.rid, '{"a":1}', {
			"content-type": "application/json",
			"x-inbound-token": gone.secret ?? "",
		});
		expect(res?.status).toBe(404);
		const log = await send("GET", `${prefix}/targets/${gone.rid}/deliveries`);
		expect(log?.status).toBe(404);
	});
});
