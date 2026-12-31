import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);
const createPath = "/opus-server/api/fork";
const prefix = "/opus-server/api";
const call = async (method: string, path: string, payload?: unknown) => {
	const url = new URL(path === createPath ? path : `${prefix}${path}`, "http://localhost");
	const request = new Request(url, {method, ...(payload === undefined ? {} : {body:JSON.stringify(payload),headers:{"content-type":"application/json"}})});
 const response = await dispatch(request, url, url.pathname);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return { status: response.status, value: response.status === 204 ? undefined : await response.json() };
};

test("forks persist edits, status and views", async () => {
	const created = await call("POST", createPath, { objectProperties: { object1: { amount: 1 } }, editedSeries: { series1: [1] } });
	expect(created.status).toBe(200);
	const rid = created.value.forkRid;
	expect(rid).toStartWith("ri.opus.main.fork.");
	const read = await call("GET", `/fork/${rid}`);
	expect(read.status).toBe(200);
	expect(read.value.objectProperties.object1.amount).toBe(1);
	expect((await call("POST", `/fork/${rid}`, { objectProperties: { object2: { amount: 2 } } })).status).toBe(204);
	const legacy = await call("GET", `/fork/${rid}/view`);
	expect(legacy.status).toBe(200);
	expect(legacy.value.fork.objectProperties.object2.amount).toBe(2);
	const v2 = await call("GET", `/fork/${rid}/v2/view`);
	expect(v2.status).toBe(200);
	expect(v2.value.fork.editedObjects).toEqual(["object2"]);
	expect(v2.value.fork.editedSeries).toEqual({ series1: [1] });
	expect((await call("POST", `/fork/${rid}/status`, { type: "completed", completed: {} })).status).toBe(204);
	const status = await call("GET", `/fork/${rid}/status`);
	expect(status.status).toBe(200);
	expect(status.value).toEqual({ type: "completed", completed: {} });
 const persisted = await kvGet("vertex-forks", rid);
 expect(persisted).toMatchObject({objectProperties:{object2:{amount:2}},editedSeries:{series1:[1]},status:status.value});
 const other = await call("POST", createPath, {objectProperties:{object3:{amount:3}}});
 expect((await call("GET", `/fork/${other.value.forkRid}/status`)).value).toBe("OPEN");
 expect((await call("GET", `/fork/${rid}`)).value.objectProperties).toEqual({object2:{amount:2}});
 const wrapped = await call("POST", createPath, { fork: { label: "Wrapped", status: "DRAFT" } });
 expect(wrapped.status).toBe(200);
 const wrappedPath = `/fork/${wrapped.value.forkRid}`;
 expect((await call("GET", `${wrappedPath}/status`)).value).toBe("DRAFT");
 expect((await call("POST", wrappedPath, {fork:{label:"Edited"}})).status).toBe(204);
 expect((await call("POST", `${wrappedPath}/status`, null)).status).toBe(400);
 expect((await call("GET", wrappedPath)).value).toEqual({forkRid:wrapped.value.forkRid, label:"Edited",status:"DRAFT"});
 const updates = await Promise.all([
  call("POST", `/fork/${rid}`, { label: "Reviewed" }),
  call("POST", `/fork/${rid}/status`, "CLOSED"),
 ]);
 expect(updates.map(({status}) => status)).toEqual([204, 204]);
 expect((await call("GET", `/fork/${rid}`)).value).toMatchObject({label:"Reviewed",status:"CLOSED"});
 expect((await call("GET", "/fork/missing")).status).toBe(404);
});

test("scenario forks remain readable and editable through the fork service", async () => {
 const saved = await call("POST", "/scenarios/v2/scenario/save", {scenario:{forkOverrides:{objectProperties:{"ri.obj.7":{qty:9}}}}});
 expect(saved.status).toBe(200);
 const applied = await call("POST", `/scenarios/v2/scenario/${saved.value.scenario.scenarioRid}/apply`, {});
 expect(applied.status).toBe(200);
 const rid = applied.value.fork.forkRid;
 expect((await call("GET", `/fork/${rid}`)).value.objectProperties).toEqual({"ri.obj.7":{qty:9}});
 expect((await call("POST", `/fork/${rid}/status`, "CLOSED")).status).toBe(204);
 expect((await call("GET", `/fork/${rid}/status`)).value).toBe("CLOSED");
 expect((await call("GET", `/fork/${rid}`)).value.objectProperties).toEqual({"ri.obj.7":{qty:9}});
});
