import { beforeAll, expect, test } from "bun:test";
import { migrate, pg } from "../db";
import { fallbackUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

await migrate();
const org = crypto.randomUUID();
const call = async (suffix: string, method: string, payload: unknown, organization = org) => {
 const paths: Record<string, string> = {
 "": `/backpack-rest/api/organization-preferences/${organization}`,
 "/apps": `/backpack-rest/api/organization-preferences/${organization}/apps`,
 "/cross-app": `/backpack-rest/api/organization-preferences/${organization}/cross-app`,
 };
 const url = new URL(paths[suffix], "http://localhost");
 const res = await dispatch(new Request(url,{method,body:JSON.stringify(payload)}),url,url.pathname);
 expect(res?.status).toBe(200);
 return res?.json();
};
test("organization settings persist, filter, and clear independently", async()=>{
 const dark = {defaultValue:{type:"string",string:"dark"},groupRules:[]};
 const light = {defaultValue:{type:"string",string:"light"},groupRules:[{groupId:"staff",value:dark.defaultValue}]};
 await call("","PUT",{crossApp:[{preferenceId:"theme",setting:dark}],app:{panel:[{preferenceId:"theme",setting:light},{preferenceId:"layout",setting:dark}]}});
 const url = new URL(`/backpack-rest/api/organization-preferences/${org}`, "http://localhost");
 const rejected = await dispatch(new Request(url,{method:"PUT",body:JSON.stringify({app:{"":[{preferenceId:"theme"}]}})}),url,url.pathname);
 expect(rejected?.status).toBe(400);
 expect(await call("/cross-app","POST",{})).toEqual({settings:{theme:dark}});
 expect(await call("/apps","POST",{filters:[{appId:"panel",preferenceIds:["theme"]}]})).toEqual({settings:{panel:{theme:light}}});
 expect(await call("/cross-app","POST",{},crypto.randomUUID())).toEqual({settings:{}});
 await call("","PUT",{crossApp:[{preferenceId:"theme"}]});
 expect(await call("/cross-app","POST",{})).toEqual({settings:{}});
 expect(await call("/apps","POST",{})).toEqual({settings:{panel:{theme:light,layout:dark}}});
 await call("","PUT",{app:{panel:[{preferenceId:"theme",setting:dark},{preferenceId:"layout"}]}});
 expect(await call("/apps","POST",{filters:[{appId:"panel"}]})).toEqual({settings:{panel:{theme:dark}}});
 expect(await call("/apps","POST",{filters:[{appId:"panel",preferenceIds:["missing"]}]})).toEqual({settings:{panel:{}}});
 const stored = await pg`select app, preference, setting from organization_preference_settings where organization=${org}`;
 expect(stored).toHaveLength(1);
 expect(stored[0]).toMatchObject({app:"panel",preference:"theme",setting:dark});
 await userContext.run({...fallbackUser,isAdmin:false,roles:[]},async()=>{
  const response=await dispatch(new Request(url,{method:"PUT",body:JSON.stringify({app:{panel:[{preferenceId:"theme",setting:light}]}})}),url,url.pathname);
  expect(response?.status).toBe(403);
 });
 expect(await call("/apps","POST",{filters:[{appId:"panel"}]})).toEqual({settings:{panel:{theme:dark}}});
});
