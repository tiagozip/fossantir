import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";
import { fallbackUser, userContext } from "../lib/current-user";
import { setOrganizationMembers } from "../lib/access";

beforeAll(loadServices);
const base = "/multipass/api/organizations";
const call = async (method: string, path: string, data?: unknown) => {
 const url = new URL(`${base}${path}`,"http://localhost");
 const res = await dispatch(new Request(url,{method,body:JSON.stringify(data)}),url,url.pathname);
 if(!res) throw new Error(`unhandled ${path}`);
 expect(res.ok).toBe(true);
 return res.status === 204 ? undefined : res.json();
};

test("organization v2 metadata and permissions reflect shared management state",async()=>{
 const first=await call("POST","",{displayName:"V2 Alpha",description:"first description"});
 const second=await call("POST","",{displayName:"V2 Beta",description:"second description"});
 const rid=first.rid;
 const marking=rid.split(".").pop();
 const byRid=()=>call("PUT","/v2/metadata",[rid,second.rid,"missing"]);
 expect(await byRid()).toMatchObject({[rid]:{displayName:"V2 Alpha",description:"first description"},[second.rid]:{displayName:"V2 Beta"}});
 expect(Object.keys(await call("PUT","/v2/metadata",["missing"]))).toEqual([]);
 expect(await call("PUT","/v2/metadata/marking",[marking,"missing"])).toMatchObject({[marking]:{organizationRid:rid}});
 const page=await call("GET","/v2/metadatas?pageSize=1");
 expect(page.values).toHaveLength(1);
 expect(page.nextPageToken).not.toBeNull();
 const next=await call("GET",`/v2/metadatas?pageSize=1&pageToken=${page.nextPageToken}`);
 expect(next.values[0].organizationRid).not.toBe(page.values[0].organizationRid);
 const permissions=()=>call("PUT","/v2/permissions",[rid,"missing"]);
 expect(await permissions()).toMatchObject({[rid]:{organizationRid:rid,canAdminister:true,administrators:{}}});
 expect(Object.keys(await call("PUT","/v2/permissions",["missing"]))).toEqual([]);
 await call("POST",`/${rid}/administrators`,{principalIdMap:{alice:["ADMIN"]}});
 await call("PUT","/permissions",[{organizationRid:rid,additionalPermissions:{[second.rid]:{allowDiscoverUsers:true}}}]);
 expect(await permissions()).toMatchObject({[rid]:{administrators:{alice:["ADMIN"]},crossOrganizationPermissions:{[second.rid]:{allowDiscoverUsers:true}}}});
 await call("PUT",`/${rid}`,{displayName:"V2 Renamed"});
 expect((await byRid())[rid].displayName).toBe("V2 Renamed");
 const member = {...fallbackUser,id:"v2-member",isAdmin:false,roles:[]};
 setOrganizationMembers(rid,[member.id]);
 await userContext.run(member,async()=>{
  expect((await permissions())[rid]).toMatchObject({canView:true,canAdminister:false,canEdit:false});
 });
 const url = new URL(`${base}/${rid}`,"http://localhost");
 expect((await dispatch(new Request(url,{method:"DELETE"}),url,url.pathname))?.status).toBe(204);
 expect((await byRid())[rid]).toBeUndefined();
 expect(await call("PUT","/v2/metadata/marking",[marking])).toEqual({});
 expect(await call("PUT","/v2/permissions",[rid])).toEqual({});
});

test("organization v2 metadata by marking and paging use literal multipass paths", async () => {
	const send = async (method: string, path: string, data?: unknown) => {
		const url = new URL(path, "http://localhost");
		const res = await dispatch(new Request(url, { method, body: data === undefined ? undefined : JSON.stringify(data) }), url, url.pathname);
		expect(res?.status).toBe(200);
		return res?.json();
	};
	const created = await send("POST", "/multipass/api/organizations", { displayName: "Paged marking org", description: "marking lookup" });
	const marking = created.rid.split(".").pop();
	const byMarking = await send("PUT", "/multipass/api/organizations/v2/metadata/marking", [marking, "unknown-marking"]);
	expect(Object.keys(byMarking)).toEqual([marking]);
	expect(byMarking[marking]).toMatchObject({ organizationRid: created.rid, displayName: "Paged marking org", description: "marking lookup" });
	await send("PUT", `/multipass/api/organizations/${created.rid}`, { displayName: "Renamed marking org" });
	expect((await send("PUT", "/multipass/api/organizations/v2/metadata/marking", [marking]))[marking].displayName).toBe("Renamed marking org");
	const seen: string[] = [];
	let token: string | null = null;
	do {
		const page: { values: Array<{ organizationRid: string }>; nextPageToken: string | null } = await send("GET", `/multipass/api/organizations/v2/metadatas?pageSize=1${token ? `&pageToken=${token}` : ""}`);
		expect(page.values.length).toBeLessThanOrEqual(1);
		seen.push(...page.values.map((v) => v.organizationRid));
		token = page.nextPageToken;
	} while (token);
	expect(seen).toContain(created.rid);
	expect(new Set(seen).size).toBe(seen.length);
});
