import { expect, test } from "bun:test";
import { fallbackUser, userContext } from "../lib/current-user";
import { kvGet } from "../db";
import service from "../services/data-health";

const call = async (method: string, path: string, input?: unknown) => {
 const url = new URL(`http://localhost/data-health/api${path}`);
 const response = await service.handle({ req: new Request(url, {method}), url, path: url.pathname, method, body: async () => input });
 if (!response) throw new Error(`unhandled ${path}`);
 expect(response.status).toBe(200);
 return response.json();
};

test("tracks check and check-group notification subscriptions", async () => {
 const checkRid = await call("POST", "/checks/v2", {checkName: "freshness", participants: [{datasetRid: "ri.foundry.main.dataset.notify-target", branchId: "master", columnNames: []}]});
 const group = await call("POST", "/checkgroups", {checkGroupName: "notify-group", checkRids: [checkRid]});
 const other = { ...fallbackUser, id: "viewer", isAdmin: false, roles: [] };
 expect(await call("GET", `/notifications/manage/permission?checkGroupRid=${group.rid}`)).toBe(true);
 expect(await userContext.run(other, () => call("GET", `/notifications/manage/permission?checkGroupRid=${group.rid}`))).toBe(false);
 await call("POST", `/notifications/subscribe/users/${checkRid}/v2`, {severity: "CRITICAL", usersAndGroupsToSubscribe: {users: [fallbackUser.id, "alice"], groups: ["ops"]}});
 expect((await call("POST", "/notifications/subscribed/all", {})).checks[checkRid]).toBe("CRITICAL");
 expect(await call("POST", "/notifications/subscribed/permission", [checkRid, "other"])).toEqual({[checkRid]: "CRITICAL", other: "none"});
 expect((await call("POST", "/notifications/subscribed/users?severity=CRITICAL", [checkRid]))[checkRid]).toContain("alice");
 expect((await call("POST", "/notifications/subscribed/users/v2", {checkRids: [checkRid], severity: "CRITICAL"})).subscribedUsersAndGroups[checkRid].groups).toEqual(["ops"]);
 await call("POST", `/notifications/subscribe/checkgroup/users/${group.rid}`, {users: [fallbackUser.id], groups: ["ops"]});
 expect(await call("POST", "/notifications/subscribed/checkgroup/permission", [group.rid, "missing"])).toEqual([group.rid]);
 expect((await call("POST", "/notifications/subscribed/checkgroup/users", {checkGroupRids: [group.rid]})).subscribedUsersAndGroups[group.rid]).toEqual({users: [fallbackUser.id], groups: ["ops"]});
 await call("POST", `/notifications/unsubscribe/checkgroup/users/${group.rid}`, { usersAndGroupsToUnsubscribe: { users: [], groups: ["ops"] } });
 expect((await call("POST", "/notifications/subscribed/checkgroup/users", {checkGroupRids: [group.rid]})).subscribedUsersAndGroups[group.rid]).toEqual({users: [fallbackUser.id], groups: []});
 await call("POST", `/notifications/unsubscribe/checkgroup/${group.rid}`);
 expect((await call("POST", "/notifications/subscribed/checkgroup/users", {checkGroupRids: [group.rid]})).subscribedUsersAndGroups[group.rid]).toEqual({users: [], groups: []});
});

const check = () => call("POST", "/checks/v2", { checkName: "freshness" });
const subscribers = async (rid: string, severity = "MODERATE") =>
 (await call("POST", "/notifications/subscribed/users/v2", {checkRids: [rid], severity})).subscribedUsersAndGroups[rid];

test("legacy subscriptions and self unsubscribe update the same severity subscribers as v2", async () => {
 const rid = await check();
 await call("POST", `/notifications/subscribe/users/${rid}?severity=CRITICAL`, [fallbackUser.id, "alice", "alice", "bob"]);
 expect(await subscribers(rid, "CRITICAL")).toEqual({users: [fallbackUser.id, "alice", "bob"], groups: []});
 expect(await subscribers(rid)).toEqual({users: [], groups: []});
 await call("POST", `/notifications/unsubscribe/users/${rid}`, ["alice"]);
 expect(await subscribers(rid, "CRITICAL")).toEqual({users: [fallbackUser.id, "bob"], groups: []});
 await call("POST", `/notifications/unsubscribe/${rid}`);
 expect(await subscribers(rid, "CRITICAL")).toEqual({users: ["bob"], groups: []});
 expect((await call("POST", "/notifications/subscribed/permission", [rid]))[rid]).toBe("none");
 await call("POST", `/notifications/subscribe/users/${rid}/v2`, {severity: "MODERATE", usersAndGroupsToSubscribe: {users: ["alice"], groups: ["ops", "retain"]}});
 await call("POST", `/notifications/unsubscribe/users/${rid}/v2`, {usersAndGroupsToUnsubscribe: {users: ["bob"], groups: ["ops"]}});
 expect(await subscribers(rid)).toEqual({users: ["alice"], groups: ["retain"]});
 expect(await subscribers(rid, "CRITICAL")).toEqual({users: [], groups: []});
});

test("bulk subscriptions persist per-check principals and only remove requested members", async () => {
 const first = await check();
 const second = await check();
 await call("POST", "/notifications/subscribe/users/bulk", {
  [first]: {severity: "CRITICAL", usersAndGroupsToSubscribe: {users: ["alice", "bob"], groups: ["ops"]}},
  [second]: {severity: "MODERATE", usersAndGroupsToSubscribe: {users: ["carol"], groups: ["keep"]}},
 });
 expect(await subscribers(first, "CRITICAL")).toEqual({users: ["alice", "bob"], groups: ["ops"]});
 expect(await subscribers(second)).toEqual({users: ["carol"], groups: ["keep"]});
 await call("POST", "/notifications/unsubscribe/users/bulk", {
  [first]: {usersAndGroupsToUnsubscribe: {users: ["alice"], groups: ["ops"]}},
  [second]: {usersAndGroupsToUnsubscribe: {users: ["carol"], groups: []}},
 });
 expect(await subscribers(first, "CRITICAL")).toEqual({users: ["bob"], groups: []});
 expect(await subscribers(second)).toEqual({users: [], groups: ["keep"]});
 const saved = await kvGet<{checkSubscribers: Record<string, unknown>; subscriptions: Record<string, string>}>("data-health", "state");
 expect(saved?.checkSubscribers[first]).toEqual({CRITICAL: {users: ["bob"], groups: []}});
 expect(saved?.checkSubscribers[second]).toEqual({MODERATE: {users: [], groups: ["keep"]}});
 expect(saved?.subscriptions["users/bulk"]).toBeUndefined();
});
