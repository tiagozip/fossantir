import { expect, test } from "bun:test";
import service from "../services/foundry-inference";

const call = async (method: string, path: string, payload: unknown = {}) => {
 const url = new URL(`http://localhost/foundry-inference/api${path}`);
 const response = await service.handle({url,path:url.pathname,method,req:new Request(url,{method}),body:async()=>payload});
 if (!response) throw new Error(`Unhandled ${path}`);
 expect(response.status).toBe(200);
 return response.json();
};
const scope = {scopingEntityRid:"ri.compass.main.folder.home",configScopeType:"NAMESPACE_SCOPED"};
const action = (name: string, ids: string[]) => ({type:"applyMarkingsAction",applyMarkingsAction:{inferenceActionName:name,markingIds:ids}});

test("action registry writes, updates, filters, and lists stored actions", async () => {
 const created = await call("POST", "/inference-action/putInferenceActionForScope", {scope,inferenceActionRequest:action("Original",["a"])});
 const inferenceActionRid = created.inferenceActionRid;
 await call("POST", "/inference-action/updateInferenceAction", {inferenceActionRid,updatedInferenceAction:action("Updated",["b","c"])});
 const selected = await call("POST", "/inference-action/getInferenceActions", {inferenceActionRids:[inferenceActionRid,"missing"]});
 expect(selected.inferenceActions).toHaveLength(1);
 expect(selected.inferenceActions[0].applyMarkingsAction.markingIds).toEqual(["b","c"]);
 expect(selected.inferenceActions[0].applyMarkingsAction.metadata.inferenceResourceName).toBe("Updated");
 expect((await call("POST", "/inference-action/getInferenceActions", {inferenceActionRids:["missing"]})).inferenceActions).toEqual([]);
 const scoped = await call("POST", "/inference-action/getInferenceActionsForScope", {scope});
 expect(scoped.inferenceActions).toContainEqual(selected.inferenceActions[0]);
 const other = await call("POST", "/inference-action/getInferenceActionsForScope", {scope:{...scope,scopingEntityRid:"other"}});
 expect(other.inferenceActions).toEqual([]);
 const all = await call("GET", "/inference-action/getAllInferenceActions");
 expect(all.inferenceActions).toContainEqual(selected.inferenceActions[0]);
 await call("POST", "/inference-action/deleteInferenceActionsByRids", {inferenceActionRids:[inferenceActionRid]});
 const after = await call("GET", "/inference-action/getAllInferenceActions");
 expect(after.inferenceActions).not.toContainEqual(selected.inferenceActions[0]);
});
