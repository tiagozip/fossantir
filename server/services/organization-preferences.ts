import { pg } from "../db";
import { actsForOrganization, listOrganizations } from "../lib/access";
import { permissionDenied } from "../lib/conjure";
import { hasCurrentOrganizationRole } from "../lib/current-user";
import { json, type Service } from "../router";

type Change = { preferenceId: string; setting?: { defaultValue?: unknown; groupRules: unknown[] } | null };
const prefix = "/backpack-rest/api/organization-preferences";
const svc: Service = {
 name: "organization-preferences", prefix,
 handle: async ({path,method,body}) => {
 const match=path.slice(prefix.length).match(/^\/([^/]+)(\/apps|\/cross-app)?$/);
 if (!match) return undefined;
 const org=decodeURIComponent(match[1]);
 const scope=match[2];
 if(method !== (scope ? "POST":"PUT")) return undefined;
 const shared=scope && !listOrganizations().some(({rid})=>rid===org);
 if(!shared && !actsForOrganization(org)) return permissionDenied();
 const req = await body() ?? {};
 if(!scope){
 if(!hasCurrentOrganizationRole("organization-administrator")) return json({errorCode:"PERMISSION_DENIED",errorName:"Default:PermissionDenied"},403);
 const grouped: [string,Change[]][] = Object.entries(req.app ?? {});
 if(grouped.some(([app])=>!app))return json({errorCode:"INVALID_ARGUMENT",errorName:"Default:InvalidArgument"},400);
 grouped.push(["",req.crossApp ?? []]);
 if(grouped.some(([,changes])=>!Array.isArray(changes)||changes.some(c=>!c||typeof c.preferenceId!=="string"||(c.setting!=null&&!Array.isArray(c.setting.groupRules)))))return json({errorCode:"INVALID_ARGUMENT",errorName:"Default:InvalidArgument"},400);
 await pg.begin(async tx=>{for(const [app,changes] of grouped)for(const {preferenceId,setting} of changes){if(setting==null){await tx`delete from organization_preference_settings where organization=${org} and app=${app} and preference=${preferenceId}`;continue;}await tx`insert into organization_preference_settings values (${org},${app},${preferenceId},${setting}) on conflict(organization,app,preference) do update set setting=excluded.setting`;}});
 return json({});
 }
 const rows=await pg`select app,preference,setting from organization_preference_settings where organization=${org}`;
 const select=(app:string, ids?: string[])=>Object.fromEntries(rows.filter(r=>r.app===app&&(!ids?.length||ids.includes(r.preference))).map(r=>[r.preference,r.setting]));
 if(scope==="/cross-app")return json({settings:select("",req.preferenceIds)});
 const filters=req.filters??Array.from(new Set(rows.map(r=>r.app).filter(Boolean)),appId=>({appId}));
 return json({settings:Object.fromEntries(filters.filter((f:{appId:string})=>f.appId).map((f:{appId:string;preferenceIds?:string[]})=>[f.appId,select(f.appId,f.preferenceIds)]))});
 }};
 export default svc;
