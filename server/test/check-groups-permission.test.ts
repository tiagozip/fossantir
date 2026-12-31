import { expect, test } from "bun:test";
import { userContext, fallbackUser } from "../lib/current-user";
import service from "../services/data-health";

const call = async (path: string, input: unknown) => {
 const url = new URL(`http://localhost/data-health/api${path}`);
 const response = await service.handle({ req: new Request(url, {method: "POST"}), url, path: url.pathname, method: "POST", body: async () => input });
 if (!response) throw new Error("unhandled");
 expect(response.status).toBe(200);
 return response.json();
};

test("check group permissions reflect grants and unknown groups", async () => {
 const group = await call("/checkgroups", {checkGroupName: "permissions"});
 const rid = group.rid;
 const other = { ...fallbackUser, id: "other-user", isAdmin: false, roles: [] };
 expect((await userContext.run(other, () => call("/checkgroups/permission", {checkGroupRids: [rid, "missing"]}))).checkGroupRidsToPermission).toEqual({[rid]: "NONE", missing: "NONE"});
 await call(`/checkgroups/${rid}/permission/set`, { usersToSetPermission: [{checkGroupPermission: "VIEW", allowedUsers: [other.id], allowedGroups: []}] });
 expect((await userContext.run(other, () => call("/checkgroups/permission", {checkGroupRids: [rid]}))).checkGroupRidsToPermission[rid]).toBe("VIEW");
});
