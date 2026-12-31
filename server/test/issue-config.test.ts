import { expect, test } from "bun:test";
import { kvSet } from "../db";
import issueConfig from "../services/issue-config";
import { openIssue } from "../services/issues";
const base = "/issues/api";
const call = async (method: string, path: string, payload?: unknown) => {
  const url = new URL(`http://localhost${base}${path}`);
  const response = await issueConfig.handle({
    path: url.pathname,
    url,
    method,
    req: new Request(url, { method }),
    body: async () => payload,
  });
  expect(response).toBeDefined();
  expect(response?.status).toBeLessThan(300);
  return (response as Response).json();
};
test("issue configuration persists support teams and resolves issue settings", async () => {
  await kvSet("issue-config", "support", []);
  const created = await call("PUT", "/config/support", {
    supportTeamRid: "team-one",
    name: "Support",
    issueCreationRedirect: "/help",
    editorIds: [],
  });
  expect(created.rid).toStartWith("ri.issues.main.support-config.");
  const rid = created.rid;
  const issue = openIssue({ title: "needs support", supportType: "team-one" });
  expect(
    (await call("GET", `/config/config/${issue.rid}`)).supportConfig.rid,
  ).toBe(rid);
  expect(
    (await call("GET", `/config/configV2/${issue.rid}`)).supportTeamRid,
  ).toBe("team-one");
  expect(
    (await call("GET", "/config/issue-creation-redirects")).redirects[
      "team-one"
    ],
  ).toBe("/help");
  expect(
    (
      await call("POST", "/config/permissions", {
        configRids: [rid, "missing"],
      })
    ).permissions,
  ).toEqual({
    [rid]: { canView: true, canEdit: true, canDelete: true },
    missing: { canView: false, canEdit: false, canDelete: false },
  });
  await call("PUT", "/config/support", {
    supportTeamRid: "team-two",
    name: "Another Support",
    memberIds: ["other-user"],
  });
  const supportTeamsForUser = await call("POST", "/config/support-teams-for-user");
  expect(supportTeamsForUser.supportTeams).toContain("team-one");
  expect(supportTeamsForUser.supportTeams).not.toContain("team-two");
  await call("PUT", "/config/support", {
    rid,
    supportTeamRid: "team-one",
    name: "Support",
    issueCreationRedirect: "/help",
    editorIds: [],
  });
  expect(await call("POST", "/config/support/all", { configRids: [] })).toEqual({
    values: [],
    supportConfigs: [],
    nextPageToken: null,
  });
  expect(
    (await call("POST", "/config/support/all", {})).values,
  ).toHaveLength(2);
  const firstPage = await call("POST", "/config/support/all", { pageSize: 1 });
  expect(firstPage.values).toHaveLength(1);
  expect(firstPage.nextPageToken).toBe("1");
  const secondPage = await call("POST", "/config/support/all", {
    pageSize: 1,
    pageToken: firstPage.nextPageToken,
  });
  expect(secondPage.values).toHaveLength(1);
  expect(secondPage.values[0].rid).not.toBe(firstPage.values[0].rid);
  expect(
    (await call("PUT", `/config/support/${rid}`, { name: "New team" })).name,
  ).toBe("New team");
  expect(
    (await call("POST", "/config/support/all", { configRids: [rid] })).values[0]
      .name,
  ).toBe("New team");
  await call("PUT", "/config/update-support-team-status-automation", {
    supportTeamRid: "team-one",
    statusAutomation: { onResolve: "CLOSED" },
  });
  expect(
    (await call("GET", `/config/configV2/${issue.rid}`)).statusAutomation
      .onResolve,
  ).toBe("CLOSED");
  await call("PUT", `/config/support/${rid}`, { enabled: false });
  expect((await call("GET", `/config/config/${issue.rid}`)).supportTeamRid).toBe("team-two");
  expect((await call("GET", "/config/issue-creation-redirects")).redirects).toEqual({});
  expect((await call("POST", "/config/support-teams-for-user")).supportTeams).not.toContain("team-one");
  expect((await call("POST", "/config/support/all", { enabled: false })).values.map((config: { rid: string }) => config.rid)).toEqual([rid]);
  expect((await call("POST", "/config/support/all", { configRids: [rid] })).values[0].statusAutomation).toEqual({ onResolve: "CLOSED" });
});
