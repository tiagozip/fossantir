import { expect, test } from "bun:test";
import { kvGet, kvSet } from "../db";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

const call = async (method: string, path: string, input?: unknown) => {
 const url=new URL(`http://localhost/magritte-coordinator/api${path}`);
 const req=new Request(url,{method,body:input===undefined?undefined:JSON.stringify(input),headers:{'content-type':'application/json'}});
 const res=await dispatch(req,url,url.pathname);
 if(!res) throw new Error(`unhandled ${path}`);
 return res;
};

test('PluginService lists imported plugins, tracks assignments and migrates into Compass',async()=>{
 await loadServices();
 const id=crypto.randomUUID();
 const agent=crypto.randomUUID();
 const existing=(await kvGet<Record<string,unknown>>('magritte-plugins','plugins'))??{};
 await kvSet('magritte-plugins','plugins',{...existing,[id]:{id,name:'Example plugin',driverFileName:'example.jar',agentIds:[agent,'other-agent']}});
 expect((await (await call('GET','/plugin-store/plugins')).json())[id].driverFileName).toBe('example.jar');
 expect(await (await call('GET','/plugin-store/plugins/rids')).json()).toContain(id);
 expect((await (await call('GET',`/plugin-store/plugins/agent/${agent}`)).json())[id].name).toBe('Example plugin');
 expect(await (await call('GET',`/plugin-store/plugin/${id}/agents`)).json()).toEqual([agent,'other-agent']);
 expect(await (await call('POST','/plugin-store/plugin/metadata',[id,'missing'])).json()).toEqual({[id]:{id,name:'Example plugin',driverFileName:'example.jar',agentIds:[agent,'other-agent']}});
 expect(await (await call('POST','/plugin-store/plugin/metadata',['toString', '__proto__'])).json()).toEqual({});
 expect((await call('POST','/plugin-store/plugin/metadata',{pluginIds:[3]})).status).toBe(400);
 expect((await (await call('GET','/plugin-store/plugin/migration/status')).json())[id]).toEqual({type:'notMigrated',notMigrated:{}});
 const [migration, concurrentMigration] = await Promise.all([
   call('PUT',`/plugin-store/plugin/${id}/migrate`,{parentRid:null}),
   call('PUT',`/plugin-store/plugin/${id}/migrate`,{parentRid:null}),
 ]);
 const migrated=await migration.json();
 expect((await concurrentMigration.json()).resourceRid).toBe(migrated.resourceRid);
 expect(resources.find(r=>r.rid===migrated.resourceRid)?.name).toBe('Example plugin');
 const resourceIndex = resources.findIndex(r => r.rid === migrated.resourceRid);
 expect(resourceIndex).toBeGreaterThanOrEqual(0);
 resources.splice(resourceIndex, 1);
 expect((await (await call('PUT',`/plugin-store/plugin/${id}/migrate`,{parentRid:null})).json()).resourceRid).toBe(migrated.resourceRid);
 expect(resources.filter(r=>r.rid===migrated.resourceRid)).toHaveLength(1);
 expect(await kvGet<Record<string, {migratedResourceRid: string}>>('magritte-plugins','plugins')).toMatchObject({[id]: {migratedResourceRid: migrated.resourceRid}});
 const status=await (await call('GET','/plugin-store/plugin/migration/status')).json();
 expect(status[id]).toEqual({type:'migrated',migrated:{resourceRid:migrated.resourceRid}});
 expect((await call('DELETE',`/plugin-store/plugin/${id}/agent/${agent}`)).status).toBe(200);
 expect((await (await call('GET',`/plugin-store/plugins/agent/${agent}`)).json())[id]).toBeUndefined();
 expect(await (await call('GET',`/plugin-store/plugin/${id}/agents`)).json()).toEqual(['other-agent']);
 expect((await call('DELETE',`/plugin-store/plugin/${id}`)).status).toBe(200);
 expect(await (await call('GET','/plugin-store/plugins/rids')).json()).not.toContain(id);
 expect(await (await call('POST','/plugin-store/plugin/metadata',{pluginIds:[id]})).json()).toEqual({});
 expect((await call('GET',`/plugin-store/plugin/${id}/agents`)).status).toBe(404);
 expect((await call('PUT',`/plugin-store/plugin/${id}/migrate`,{parentRid:null})).status).toBe(404);
 expect((await (await call('GET','/plugin-store/plugin/migration/status')).json())[id]).toBeUndefined();
});

test('concurrent assignment removals and plugin deletes preserve both changes', async () => {
 await loadServices();
 const id=crypto.randomUUID();
 const second=crypto.randomUUID();
 const existing=(await kvGet<Record<string,unknown>>('magritte-plugins','plugins'))??{};
 await kvSet('magritte-plugins','plugins',{...existing,[id]:{id,name:'First',agentIds:['a','b']},[second]:{id:second,name:'Second',agentIds:[]}});
 const removed=await Promise.all([
   call('DELETE',`/plugin-store/plugin/${id}/agent/a`),
   call('DELETE',`/plugin-store/plugin/${id}/agent/b`),
 ]);
 expect(removed.map((r)=>r.status)).toEqual([200,200]);
 expect(await (await call('GET',`/plugin-store/plugin/${id}/agents`)).json()).toEqual([]);
 const deleted=await Promise.all([
   call('DELETE',`/plugin-store/plugin/${id}`),
   call('DELETE',`/plugin-store/plugin/${second}`),
 ]);
 expect(deleted.map((r)=>r.status)).toEqual([200,200]);
 const ids=await (await call('GET','/plugin-store/plugins/rids')).json();
 expect(ids).not.toContain(id);
 expect(ids).not.toContain(second);
});
