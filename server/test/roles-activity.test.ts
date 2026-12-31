import { expect, test } from "bun:test";
import { kvGet } from "../db";
import roles from "../services/roles2";
import { conjureRequest } from "./helpers/conjure-request";
import { call } from "./conjure-call";

test("role mutations produce paginated activity filtered by set, role and template", async () => {
 const set = (await (await call(roles,"POST","/multipass/api/roles/v2/roleSets/create",{name:"Activity test",context:"PROJECT"})).json()).roleSet;
 const created = (await (await call(roles,"POST","/multipass/api/roles/v2/create",{name:"Reader",roleSetId:set.id,template:{type:"tracking",tracking:{templateId:"compass:view"}}})).json()).createdRole;
 await call(roles,"POST","/multipass/api/roles/v2/edit/ordered",{changes:[{roleId:created.id,change:{type:"updateDescription",updateDescription:{description:"Changed"}}}]});
 const paths = [
  "/roles/activity/recent",
  `/roles/activity/recent/roles/${created.id}`,
  `/roles/activity/recent/rolesets/${set.id}`,
  `/roles/activity/recent/rolesets/${set.id}/templates`,
  `/roles/activity/recent/rolesets/${set.id}/users`,
  "/roles/activity/recent/template",
  "/roles/activity/recent/templates/compass:view",
  "/roles/activity/recent/users",
 ];
 for(const path of paths) {
  const response = await conjureRequest("POST",`/multipass/api${path}`,{pageSize:1});
  expect(response.status).toBe(200);
  const page = await response.json();
  expect(page.activities).toHaveLength(1);
  expect(page.activities[0].activity.type).toBe("updateRoles");
  expect(page.activities[0].activity.updateRoles.updates[0].roleId).toBe(created.id);
  expect(page.nextPageToken).toBe("1");
 }
 const next = await (await conjureRequest("POST",`/multipass/api/roles/activity/recent/roles/${created.id}`,{pageSize:1,pageToken:"1"})).json();
 expect(next.activities[0].activity.type).toBe("createRole");
 expect(next.nextPageToken).toBeNull();
 expect((await (await conjureRequest("POST","/multipass/api/roles/activity/recent/roles/missing",{})).json()).activities).toEqual([]);
 for (const path of [
  "/multipass/api/roles/activity/recent/rolesets/missing",
  "/multipass/api/roles/activity/recent/rolesets/missing/templates",
  "/multipass/api/roles/activity/recent/rolesets/missing/users",
  "/multipass/api/roles/activity/recent/templates/missing",
 ]) {
  const page = await (await conjureRequest("POST",path,{pageSize:10})).json();
  expect(page.activities).toEqual([]);
  expect(page.nextPageToken).toBeNull();
 }
 const exhausted = await (await conjureRequest("POST",`/multipass/api/roles/activity/recent/roles/${created.id}`,{pageToken:"1000"})).json();
 expect(exhausted.activities).toEqual([]);
 expect(exhausted.nextPageToken).toBeNull();
 const untracked = (await (await call(roles,"POST","/multipass/api/roles/v2/create",{name:"Untracked",roleSetId:set.id})).json()).createdRole;
 const persisted = await kvGet<{ activities: Array<{ roleIds: string[]; templateIds: string[] }> }>("multipass-roles", "state");
 expect(persisted?.activities.at(-1)?.roleIds).toEqual([untracked.id]);
 expect(persisted?.activities.at(-1)?.templateIds).toEqual([]);
 const templates = await (await conjureRequest("POST",`/multipass/api/roles/activity/recent/rolesets/${set.id}/templates`,{})).json();
 expect(templates.activities).toHaveLength(2);
 expect(templates.activities.every((event: { activity: { type: string } }) => event.activity.type === "updateRoles" || event.activity.type === "createRole")).toBe(true);
 const users = await (await conjureRequest("POST",`/multipass/api/roles/activity/recent/rolesets/${set.id}/users`,{pageSize:1})).json();
 expect(users.activities[0].activity.createRole.roleId).toBe(untracked.id);
});
