import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { fallbackUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);
const call = async (method: string, path: string, data?: unknown) => {
 const url = new URL(path, "http://localhost");
 const req = new Request(url,{method,body:JSON.stringify(data)});
 const res = await dispatch(req,url,url.pathname);
 if(!res) throw new Error(`Unhandled ${path}`);
 expect(res.ok).toBe(true);
 return res.status===204 ? null : res.json();
};
test("organization metadata and lifecycle changes are visible across management reads",async()=>{
 const create = (displayName:string)=>call("POST","/multipass/api/organizations",{displayName});
 const {rid,markingId}=await create("Operations");
 const read = async(id = rid)=> (await call("GET","/multipass/api/organizations/all")).find((o:{rid:string})=>o.rid===id);
 const info = ()=>call("POST","/multipass/api/organizations/info",[rid,"missing"]);
 expect((await info()).map((o:{displayName:string})=>o.displayName)).toEqual(["Operations"]);
 expect(await call("POST","/multipass/api/organizations/info/markingIds",[markingId,"missing"])).toMatchObject([{rid}]);
 await call("PUT",`/multipass/api/organizations/${rid}`,{displayName:"Revised",description:"updated"});
 await call("POST",`/multipass/api/organizations/${rid}/administrators`,{principalIdMap:{person:["ADMINISTER"]}});
 expect(await read()).toMatchObject({displayName:"Revised",description:"updated",administrators:{person:["ADMINISTER"]}});
 expect(await call("GET",`/multipass/api/organizations/${rid}/administrator-types-migration-complete`)).toBe(true);
 const {rid:partner}=await create("Partner");
 const url = new URL("http://localhost/multipass/api/organizations/permissions");
 const invalidBatch = [{organizationRid:rid,additionalPermissions:{[partner]:{allowDiscoverUsers:true}}},{organizationRid:"missing",additionalPermissions:{}}];
 const rejected = await dispatch(new Request(url,{method:"PUT",body:JSON.stringify(invalidBatch)}),url,url.pathname);
 expect(rejected?.status).toBe(404);
 expect((await read()).crossOrganizationPermissions).toEqual({});
 await call("PUT","/multipass/api/organizations/permissions",[{organizationRid:rid,additionalPermissions:{[partner]:{allowDiscoverUsers:true}}},{organizationRid:partner,additionalPermissions:{[rid]:{allowDiscoverGroups:true}}}]);
 expect((await read(partner)).crossOrganizationPermissions).toEqual({[rid]:{allowDiscoverGroups:true}});
 expect((await read()).crossOrganizationPermissions).toEqual({[partner]:{allowDiscoverUsers:true}});
 await call("DELETE","/multipass/api/organizations/permissions",[{organizationRid1:rid,organizationRid2:partner}]);
 expect((await read()).crossOrganizationPermissions).toEqual({});
 expect((await read(partner)).crossOrganizationPermissions).toEqual({});
 expect(await read(partner)).toMatchObject({ rid: partner, deleted: false });
 await call("PUT",`/multipass/api/organizations/${rid}/register-for-deletion?deletionContextRid=context`);
 expect((await read()).deletionContextRid).toBe("context");
 await call("PUT",`/multipass/api/organizations/${rid}/unregister-for-deletion`);
 expect((await read()).deletionContextRid).toBeNull();
 await call("PUT",`/multipass/api/organizations/${rid}/disable`);
 expect((await read()).disabled).toBe(true);
 expect(await kvGet("multipass-organization-management", rid)).toMatchObject({disabled:true,administrators:{person:["ADMINISTER"]}});
 await call("DELETE",`/multipass/api/organizations/${rid}`);
 expect(await info()).toEqual([]);
 await call("POST",`/multipass/api/organizations/${rid}/undelete`);
 expect(await info()).toMatchObject([{rid,deleted:false,disabled:false}]);
 expect(await kvGet("multipass-organization-management", rid)).toMatchObject({deleted:false,disabled:false,displayName:"Revised"});
 await call("POST",`/multipass/api/organizations/${rid}/administrators`,{principalIdMap:{second:["USER"]}});
 await call("PUT",`/multipass/api/organizations/${rid}`,{description:"after restoration"});
 expect(await read()).toMatchObject({displayName:"Revised",description:"after restoration",administrators:{person:["ADMINISTER"],second:["USER"]}});
 expect(await kvGet("multipass-organization-management", rid)).toMatchObject({description:"after restoration",administrators:{person:["ADMINISTER"],second:["USER"]}});
 expect(await read(partner)).toMatchObject({displayName:"Partner",disabled:false,deleted:false,administrators:{}});
 const before = await read();
 await userContext.run({...fallbackUser,isAdmin:false,roles:[]},async()=>{
  for(const [method,path,data] of [
   ["POST","/multipass/api/organizations",{displayName:"Unauthorized"}],
   ["PUT",`/multipass/api/organizations/${rid}`,{displayName:"Unauthorized"}],
   ["DELETE",`/multipass/api/organizations/${rid}`,undefined],
   ["POST",`/multipass/api/organizations/${rid}/administrators`,{principalIdMap:{intruder:["ADMIN"]}}],
   ["PUT","/multipass/api/organizations/permissions",[{organizationRid:rid,additionalPermissions:{[partner]:{allowDiscoverUsers:true}}}]],
  ] as const){
   const url=new URL(path,"http://localhost");
   const response=await dispatch(new Request(url,{method,body:JSON.stringify(data)}),url,url.pathname);
   expect(response?.status).toBe(403);
  }
 });
 expect(await read()).toEqual(before);
});

test("another organization's administrators and sharing are not listed to a stranger", async () => {
	const { createOrganization, setOrganizationMembers } = await import("../lib/access");
	const { fallbackUser, userContext } = await import("../lib/current-user");
	const { conjureRequest } = await import("./helpers/conjure-request");
	const tag = crypto.randomUUID();
	const [mine, other] = [createOrganization(`mine ${tag}`), createOrganization(`other ${tag}`)];
	const as = (id: string) => ({ ...fallbackUser, id, username: id, displayName: id, isAdmin: false, roles: [], directRoles: [], inheritedRoles: [] });
	const [owner, stranger] = [as(`owner-${tag}`), as(`stranger-${tag}`)];
	setOrganizationMembers(other.rid, [owner.id]);
	setOrganizationMembers(mine.rid, [stranger.id]);
	const base = "/multipass/api/organizations";
	expect((await conjureRequest("POST", `${base}/${other.rid}/administrators`, { principalIdMap: { [owner.id]: ["METADATA"] } })).status).toBe(200);
	const read = (user: typeof owner) => userContext.run(user, async () => (await conjureRequest("POST", `${base}/info`, [other.rid])).json());
	expect((await read(owner))[0].administrators).toEqual({ [owner.id]: ["METADATA"] });
	const [seen] = await read(stranger);
	expect(seen).toMatchObject({ rid: other.rid, displayName: `other ${tag}`, administrators: {}, crossOrganizationPermissions: {} });
	const all = await userContext.run(stranger, async () => (await conjureRequest("GET", `${base}/all`)).text());
	expect(all).not.toContain(owner.id);
	expect((await userContext.run(stranger, () => conjureRequest("PUT", `${base}/${other.rid}`, { description: "x" }))).status).toBe(403);
});
