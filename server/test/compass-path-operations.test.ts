import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";

beforeAll(async () => { await loadServices(); });

const call = async (method: string, path: string, data?: unknown) => {
 const url = new URL(`http://localhost/compass/api${path}`);
 const response = await dispatch(new Request(url, { method, headers: {"content-type":"application/json"}, body: data === undefined ? undefined : JSON.stringify(data) }), url, url.pathname);
 if (!response) throw new Error(`unhandled ${path}`);
 expect(response.status).toBe(200);
 return response.json();
};

test("PathService resolves paths from resource state and changes after rename", async () => {
 const rid = "ri.compass.main.folder.proj-demo";
 const before = await call("POST", "/batch/paths", {rids:[rid, "missing"]});
 expect(before).toEqual({[rid]:"/Home/Demo Project"});
 const resource = await call("GET", "/resources?path=/Home/Demo%20Project");
 expect(resource.rid).toBe(rid);
 const byPaths = await call("POST", "/batch/resources-by-paths", ["/Home/Demo Project", "/Home/does-not-exist"]);
 expect(Object.keys(byPaths)).toEqual(["/Home/Demo Project"]);
 expect(byPaths["/Home/Demo Project"].rid).toBe(rid);
 await call("POST", `/resources/${rid}/name`, {name:"Renamed Path Project"});
 expect(await call("POST", "/batch/paths", [rid])).toEqual({[rid]:"/Home/Renamed Path Project"});
 expect((await call("GET", "/resources?path=/Home/Renamed%20Path%20Project")).rid).toBe(rid);
 expect(await call("POST", "/batch/resources-by-paths", ["/Home/Demo Project"])).toEqual({});
 await call("POST", `/resources/${rid}/name`, {name:"Demo Project"});
});
