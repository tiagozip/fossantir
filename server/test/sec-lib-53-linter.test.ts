import { afterAll, beforeAll, expect, test } from "bun:test";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let origin = "";
const admin = { cookie: "" };
const bob = { cookie: "" };
const demo = "ri.scheduler.main.schedule.demo-products";
const sweepRid = "ri.linter.main.sweep-schedule.demo";

const req = (u: { cookie: string }, method: string, path: string, body?: unknown) =>
	fetch(`${origin}${path}`, {
		method,
		headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), origin, cookie: u.cookie },
		body: body !== undefined ? JSON.stringify(body) : undefined,
	});

beforeAll(async () => {
	server = await startServer("fossantir_r18_sec_lib_53_linter", {
		FOSSANTIR_ADMIN_USERNAME: "root",
		FOSSANTIR_ADMIN_PASSWORD: "root password 1",
	});
	origin = server.origin;
	admin.cookie = (await login(origin, "root", "root password 1")).cookie;
	await req(admin, "POST", "/fossantir/api/admin/users", { username: "bob", displayName: "bob", password: "bob password 1" });
	bob.cookie = (await login(origin, "bob", "bob password 1")).cookie;
}, 200000);
afterAll(() => server?.stop());

const scheduleOf = async () => {
	const response = await req(admin, "POST", "/scheduler/api/scheduler/get-schedules", { scheduleRids: [demo] });
	const body = await response.json();
	return (body[demo] ?? body.schedules?.[demo] ?? Object.values(body)[0]) as { action: { runBuild: { numJobAttempts: number | null; forceBuild: boolean } }; versionRid: string };
};

test("a user cannot change another user's schedule through linter fix proposals", async () => {
	const before = await scheduleOf();
	expect(before.action.runBuild.numJobAttempts).toBeNull();
	const trigger = await req(admin, "POST", "/linter/api/linter/sweep-schedules/trigger-sweep-schedules", { sweepScheduleRids: [sweepRid] });
	expect(trigger.status).toBe(200);
	const search = await req(bob, "POST", "/linter/api/linter/v2/recommendations/search", { clause: { rule: ["SCHEDULE_RETRIES_DISABLED"] } });
	const hits = (await search.json()).hits as { recommendation: { rid: string; resource: { rid: string } } }[];
	const hit = hits.find((h) => h.recommendation.resource.rid === demo);
	expect(hit).toBeDefined();
	const recommendationRid = hit!.recommendation.rid;
	const proposal = await req(bob, "POST", "/linter/api/linter/fix/generateFixProposal", { recommendationRid });
	const fixProposalRid = (await proposal.json()).fixProposal?.rid;
	const accept = await req(bob, "POST", "/linter/api/linter/fix/acceptFixProposal", { recommendationRid, fixProposalRid });
	expect(accept.status).toBe(403);
	const after = await scheduleOf();
	expect(after.action.runBuild.numJobAttempts).toBeNull();
	expect(after.versionRid).toBe(before.versionRid);

	const adminProposal = await req(admin, "POST", "/linter/api/linter/fix/generateFixProposal", { recommendationRid });
	const adminRid = (await adminProposal.json()).fixProposal?.rid;
	const adminAccept = await req(admin, "POST", "/linter/api/linter/fix/acceptFixProposal", { recommendationRid, fixProposalRid: adminRid });
	expect(adminAccept.status).toBe(200);
	expect((await scheduleOf()).action.runBuild.numJobAttempts).toBe(3);
});
