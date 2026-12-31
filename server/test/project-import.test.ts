import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { byRid, resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

const call = async (method: string, relative: string, payload: unknown) => {
 const path = `/compass/api${relative}`;
 const url = new URL(path, 'http://localhost');
 const req = new Request(url, {
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(payload),
 });
 const response = await dispatch(req, url, url.pathname);
 if (!response?.ok) throw new Error(`${method} ${path}: ${response?.status}`);
 return response.status === 204 ? undefined : response.json();
};

test('service project imports share validation, context, reverse lookup and removal with Compass',async()=>{
 await loadServices();
 const source = 'ri.compass.main.folder.proj-demo';
 const sourceProject = byRid(source);
 if (!sourceProject) throw new Error('missing source project');
 const project = {...sourceProject, rid: `ri.compass.main.folder.${crypto.randomUUID()}`, name:'Import destination'};
 const root = 'ri.compass.main.folder.datasets';
 const descendant = 'ri.foundry.main.dataset.flights';
 const input = {requests:[{resourceRid:root}]};
 resources.push(project);
 try {
 const canImport = `/projects/imports/${project.rid}/can-import`;
 const serviceImport = `/projects/imports/${project.rid}/service-projects/import`;
 const rids = `/projects/imports/${project.rid}/rids`;
 const reverse = '/projects/imports/importing-projects';
 const valid = await call('PUT',canImport,input);
 expect(valid.violations[root]).toEqual([]);
 expect((await call('POST',rids,{})).values).toEqual([]);
 expect((await call('PUT',canImport,{requests:[{resourceRid:project.rid}]})).violations[project.rid]).toEqual(['ALREADY_IN_PROJECT']);
 await call('POST',serviceImport,input);
 expect((await kvGet<{ imports: Record<string, string[]> }>('compass', 'state'))?.imports[project.rid]).toEqual([root]);
 expect((await call('POST',rids,{})).values).toEqual([root]);
 expect((await call('POST',`/projects/imports/${project.rid}/context`,{resourceRids:[descendant,project.rid]}))).toEqual({directlyInProject:[project.rid],importedInProject:[descendant]});
 expect((await call('POST',reverse,{resourceRids:[descendant]})).projectRidsbyResource[descendant]).toContain(project.rid);
 const roots = (await call('POST','/projects/imports/project-content-root-rids',{projectRids:[source,project.rid]})).contentRootRidsByProject;
 expect(roots[source]).toContain(root);
 expect(roots[source]).not.toContain(descendant);
 expect(roots[project.rid]).toEqual([]);
 await call('DELETE',serviceImport,{resourceRids:[root]});
 expect((await kvGet<{ imports: Record<string, string[]> }>('compass', 'state'))?.imports[project.rid]).toEqual([]);
 expect((await call('POST',rids,{})).values).toEqual([]);
 expect((await call('POST',reverse,{resourceRids:[descendant]})).projectRidsbyResource[descendant]).not.toContain(project.rid);
 } finally { resources.splice(resources.indexOf(project),1); }
});
