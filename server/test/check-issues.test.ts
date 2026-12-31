import { expect, test } from "bun:test";
import service from "../services/data-health";

const call = async (path: string, input: unknown) => {
 const url = new URL(`http://localhost/data-health/api${path}`);
 const response = await service.handle({ req: new Request(url, {method: "POST"}), url, path: url.pathname, method: "POST", body: async () => input });
 if (!response) throw new Error(`unhandled ${path}`);
 expect(response.status).toBe(200);
 return response.json();
};

test("returns issue rids only for checks that triggered an incident", async () => {
 const failing = await call("/checks/v2", {checkName: "freshness", participants: [{datasetRid: "ri.foundry.main.dataset.missing-issue-check", branchId: "master", columnNames: []}], issueConfiguration: {shouldCreateIssue: true}});
 const quiet = await call("/checks/v2", {checkName: "freshness", participants: [{datasetRid: "ri.foundry.main.dataset.quiet-issue-check", branchId: "master", columnNames: []}], issueConfiguration: {shouldCreateIssue: false}});
 await call("/evaluate", {checkRids: [failing, quiet]});
 const issues = await call("/checks/issues", [failing, quiet]);
 expect(issues[failing]).toStartWith("ri.issues.main.issue.");
 expect(issues[quiet]).toBeUndefined();
});
