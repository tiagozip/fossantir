import { beforeAll, expect, test } from "bun:test";
import { migrate } from "../db";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";
import { lintableSchedules, patchSchedule } from "../services/scheduler";

await migrate();

const suffix = crypto.randomUUID().slice(0, 8);
const sweepRid = "ri.linter.main.sweep-schedule.demo";
const scheduleRid = "ri.scheduler.main.schedule.demo-orders";
let outsider: CurrentUser;
let admin: CurrentUser;

const call = (user: CurrentUser, path: string, payload: unknown) =>
 userContext.run(user, async () => {
  const url = new URL(`http://localhost/linter/api${path}`);
  const response = await dispatch(new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) }), url, url.pathname);
  return { status: response?.status ?? 0, body: (await response?.json().catch(() => null)) as any };
 });

const tokenMode = () => lintableSchedules().find((schedule) => schedule.rid === scheduleRid)?.tokenMode;

const tokenRecommendation = async (user: CurrentUser) => {
 await call(user, "/linter/sweep-schedules/trigger-sweep-schedules", { sweepScheduleRids: [sweepRid] });
 const search = await call(user, "/linter/v2/recommendations/search", { clause: {} });
 return search.body.hits.map((hit: any) => hit.recommendation).find((rec: any) => rec.description.rule === "USER_SCOPED_SCHEDULE" && rec.resource.rid === scheduleRid);
};

beforeAll(async () => {
 await loadServices();
 const user = await createUser({ username: `lint-out-${suffix}` });
 outsider = { id: user.id, username: user.username, displayName: user.username, email: "", isAdmin: false };
 admin = { id: crypto.randomUUID(), username: "root", displayName: "root", email: "", isAdmin: true };
 patchSchedule(scheduleRid, { tokenMode: "USER_TOKEN" });
});

test("a user who does not manage a schedule cannot fix it through the linter", async () => {
 const rec = await tokenRecommendation(admin);
 expect(rec).toBeDefined();
 const proposal = await call(outsider, "/linter/fix/generateFixProposal", { recommendationRid: rec.rid });
 expect(proposal.status).toBe(403);
 const proposalRid = (await call(admin, "/linter/fix/generateFixProposal", { recommendationRid: rec.rid })).body.fixProposal.rid;
 const accepted = await call(outsider, "/linter/fix/acceptFixProposal", { recommendationRid: rec.rid, fixProposalRid: proposalRid });
 expect(accepted.status).toBe(403);
 expect(tokenMode()).toBe("USER_TOKEN");
});

test("an admin can still accept the fix", async () => {
 const rec = await tokenRecommendation(admin);
 const proposalRid = (await call(admin, "/linter/fix/generateFixProposal", { recommendationRid: rec.rid })).body.fixProposal.rid;
 const accepted = await call(admin, "/linter/fix/acceptFixProposal", { recommendationRid: rec.rid, fixProposalRid: proposalRid });
 expect(accepted.status).toBe(200);
 expect(tokenMode()).toBe("SCOPED_TOKEN");
 patchSchedule(scheduleRid, { tokenMode: "USER_TOKEN" });
});
