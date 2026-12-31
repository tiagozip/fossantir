import { createHash } from "node:crypto";
import { beforeAll, expect, test } from "bun:test";
import { migrate, pg } from "../db";
import { ensureChain, recordAudit, verifyChain } from "../lib/audit";
import { type CurrentUser, userContext } from "../lib/current-user";
import auditExport from "../services/audit-export";

const call = (path: string, method = "GET", data?: unknown) => {
	const url = new URL(`http://localhost/audit-export/api${path}`);
	return auditExport.handle({
		url,
		path: url.pathname,
		method,
		req: new Request(url, { method }),
		body: async () => data,
	});
};

const poll = async (id: string) => {
	let job = await call(`/jobs/${id}`).then((r) => r?.json());
	for (let attempt = 0; attempt < 400; attempt++) {
		if (job.status === "succeeded" || job.status === "failed") break;
		await Bun.sleep(25);
		job = await call(`/jobs/${id}`).then((r) => r?.json());
	}
	return job;
};

const sent: { user: string; action: string; service: string }[] = [];

beforeAll(async () => {
	await migrate();
	await ensureChain();
	await pg`truncate audit_log`;
}, 60000);

test("500 recorded events form one chain that verifies", async () => {
	for (let i = 0; i < 500; i++) {
		const user = i % 2 === 0 ? "alice" : "bob";
		const compass = i % 3 === 0;
		const action = compass
			? "post compass"
			: i % 5 === 0
				? "delete foundry-catalog"
				: "post foundry-catalog";
		const path = compass
			? `/compass/api/folders/ri.compass.main.folder.${i}`
			: `/foundry-catalog/api/datasets/ri.foundry.main.dataset.${i}`;
		sent.push({ user, action, service: compass ? "compass" : "foundry-catalog" });
		await recordAudit({
			action,
			outcome: "success",
			actor: { id: `u-${user}`, username: user },
			authKind: "session",
			ip: `10.0.0.${i % 255}`,
			method: action.startsWith("delete") ? "DELETE" : "POST",
			path,
			status: 200,
			detail: { n: i, token: `secret-${i}` },
		});
	}
	const report = await verifyChain();
	expect(report).toMatchObject({ ok: true, checked: 500, unchained: 0 });
	const [{ n }] = await pg`select count(*)::int as n from audit_log`;
	expect(n).toBe(500);
}, 120000);

test("a filtered ndjson export contains exactly the matching events", async () => {
	const expected = sent.filter(
		(e) => e.user === "alice" && e.service === "compass" && e.action === "post compass",
	).length;
	const created = await call("/jobs", "POST", {
		format: "ndjson",
		user: "alice",
		service: "compass",
		operation: "post compass",
	});
	expect(created?.status).toBe(202);
	const queued = await created?.json();
	expect(queued).toMatchObject({ status: "queued", format: "ndjson" });
	const job = await poll(queued.id);
	expect(job).toMatchObject({ status: "succeeded", rowCount: expected });
	expect(expected).toBeGreaterThan(0);

	const res = await call(`/jobs/${queued.id}/download`);
	expect(res?.status).toBe(200);
	expect(res?.headers.get("content-type")).toContain("application/x-ndjson");
	expect(res?.headers.get("x-export-sha256")).toBe(job.sha256);
	const body = await res?.text();
	expect(createHash("sha256").update(body ?? "").digest("hex")).toBe(job.sha256);
	const lines = (body ?? "").trim().split("\n").map((line) => JSON.parse(line));
	expect(lines.length).toBe(expected);
	expect(
		lines.every(
			(e) =>
				e.actorUsername === "alice" &&
				e.service === "compass" &&
				e.action === "post compass" &&
				/^[0-9a-f]{64}$/.test(e.hash),
		),
	).toBe(true);
	expect(body).not.toContain("secret-");
});

test("csv exports carry a header and invalid specs are refused", async () => {
	const created = await call("/jobs", "POST", { format: "csv", service: "foundry-catalog" });
	const queued = await created?.json();
	const job = await poll(queued.id);
	expect(job.status).toBe("succeeded");
	const body = await call(`/jobs/${queued.id}/download`).then((r) => r?.text());
	expect(body?.split("\n")[0]).toStartWith("id,ts,action,outcome,actorId");
	const bad = await call("/jobs", "POST", { format: "xml" });
	expect(bad?.status).toBe(400);
	const reversed = await call("/jobs", "POST", {
		since: "2030-01-01",
		until: "2020-01-01",
	});
	expect(reversed?.status).toBe(400);
});

test("only admins can create or read export jobs", async () => {
	const alice: CurrentUser = {
		id: "u-alice",
		username: "alice",
		displayName: "Alice",
		email: "alice@example.com",
		isAdmin: false,
	};
	const res = await userContext.run(alice, () => call("/jobs", "POST", { format: "ndjson" }));
	expect(res?.status).toBe(403);
	const status = await userContext.run(alice, () => call("/pipeline-status"));
	expect(status?.status).toBe(403);
});

test("pipeline status reports the event count and chain head", async () => {
	const status = await call("/pipeline-status").then((r) => r?.json());
	expect(status).toMatchObject({ status: "ACTIVE" });
	expect(status.events).toBeGreaterThanOrEqual(500);
	expect(status.chainHead).toMatch(/^[0-9a-f]{64}$/);
});

test("editing one stored event breaks the chain at that event", async () => {
	const [target] = await pg`select id from audit_log order by id asc offset 200 limit 1`;
	await pg`update audit_log set detail = ${{ n: -1 }} where id = ${target.id}`;
	const report = await verifyChain();
	expect(report).toEqual({
		ok: false,
		checked: 200,
		brokenAt: Number(target.id),
		reason: "hash",
	});
});

test("removing the oldest events keeps the remaining chain verifiable", async () => {
	await pg`truncate audit_log`;
	for (let i = 0; i < 5; i++) {
		await recordAudit({ action: `op ${i}`, outcome: "success", path: "/compass/api/x" });
	}
	await pg`delete from audit_log where id = (select min(id) from audit_log)`;
	expect(await verifyChain()).toMatchObject({ ok: true, checked: 4 });
});

test("removing a middle event breaks the link to its successor", async () => {
	await pg`truncate audit_log`;
	for (let i = 0; i < 5; i++) {
		await recordAudit({ action: `op ${i}`, outcome: "success", path: "/compass/api/x" });
	}
	const [, , third, fourth] = await pg`select id from audit_log order by id asc limit 4`;
	await pg`delete from audit_log where id = ${third.id}`;
	expect(await verifyChain()).toEqual({
		ok: false,
		checked: 2,
		brokenAt: Number(fourth.id),
		reason: "link",
	});
});
