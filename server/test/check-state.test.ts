import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const call = async (method: string, path: string, input?: unknown) => {
 const url = new URL(`http://localhost/data-health/api${path}`);
 const req = new Request(url, {
  method,
  headers: { "content-type": "application/json" },
  body: input === undefined ? undefined : JSON.stringify(input),
 });
 const response = await dispatch(req, url, url.pathname);
 if (!response) throw new Error(`unhandled ${path}`);
 expect(response.status).toBe(200);
 return response.json();
};

test("pause, snooze history and incidents derive from persisted checks", async () => {
 const rid = await call("POST", "/checks/v2", {checkName: "freshness", participants: [{datasetRid: "ri.foundry.main.dataset.uncommitted-state", branchId: "master", columnNames: []}], issueConfiguration: {shouldCreateIssue: true}});
 await call("POST", "/evaluate", {checkRids: [rid]});
 const incidents = await call("POST", "/checks/state/batch/incidents", [rid, "missing"]);
 expect(incidents[rid].issueRid).toStartWith("ri.issues.main.issue.");
 expect(incidents.missing).toBeUndefined();
 expect(await call("POST", "/checks/state/pause", [rid])).toEqual({[rid]: false});
 await call("POST", `/checks/state/pause/${rid}`);
 expect(await call("POST", "/checks/state/pause", [rid])).toEqual({[rid]: true});
 await call("POST", "/checks/state/unpause/all");
 expect(await call("GET", "/checks/state/pause/all")).toBe(false);
 await call("POST", "/checks/state/pause/all");
 expect(await call("GET", "/checks/state/pause/all")).toBe(true);
 await call("POST", "/checks/state/unpause/all");
 await call("POST", "/checks/state/snooze", {checksToSnooze: [rid], snoozeReason: "maintenance"});
 expect((await call("POST", "/checks/state/snooze-details", [rid]))[rid].reason).toBe("maintenance");
 expect((await call("POST", "/checks/state/snooze-history", {checkRids: [rid], startExclusive: "2000-01-01T00:00:00Z"}))[rid][0].snoozeDetails.reason).toBe("maintenance");
 await call("POST", "/checks/state/unsnooze", [rid]);
 expect(await call("POST", "/checks/state/snooze-details", [rid])).toEqual({});
 expect((await call("POST", "/checks/state/snooze-history", {checkRids: [rid], startExclusive: "2000-01-01T00:00:00Z"}))[rid].map((item: {type: string}) => item.type)).toEqual(["snoozeDetails", "unsnoozeDetails"]);
 expect((await call("POST", "/checks/state/snooze-history", {checkRids: [rid], startExclusive: "2999-01-01T00:00:00Z"}))[rid]).toEqual([]);
 expect((await call("POST", "/checks/state/snooze-history", {checkRids: ["missing"], startExclusive: "2000-01-01T00:00:00Z"})).missing).toEqual([]);
});
