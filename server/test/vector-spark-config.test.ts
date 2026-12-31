import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { loadServices, type Service } from "../router";
import { saveSparkProfile } from "../services/spark-configuration-service";
import vector from "../services/vector";
import service from "../services/vector-spark-config";
import { routedOperationRequest as routed } from "./routed-operation-request";

beforeAll(async () => {
	await loadServices();
});

const call = async (path:string,method:string,input:unknown={},handler:Service=service) => {
 const url = new URL(path,"http://localhost");
 const response = await handler.handle({req:new Request(url,{method}),url,path:url.pathname,method,body:async()=>input});
 if (!response) throw new Error(`Unhandled ${method} ${path}`);
 return {status:response.status,data:response.status === 204 ? null : await response.json()};
};

test("Spark resolution merges ordered stored profiles, execution modes and branch overrides",async()=>{
 const name = `test-${crypto.randomUUID()}`;
 await saveSparkProfile({name,rid:`ri.spark.main.profile.${name}`,family:"test",overrides:[{key:"spark.executor.cores",value:"2"},{key:"spark.executor.memory",value:"2g"}],executionModes:{BATCH:{config:{"spark.executor.cores":"6"}}}});
 const config = {sparkConfig:{type:"profiles",profiles:{sparkProfiles:[name]}}};
 const created = await call("/vector/api/profiles","POST",config,vector);
 expect(created.status).toBe(200);
 const rid = created.data.rid;
 expect(await kvGet("vector:profiles",rid)).toMatchObject(config);
 const resolved = await call("/vector/api/resolve-spark-config","POST",{sparkProfiles:[name]});
 expect(resolved.status).toBe(200);
 expect(resolved.data.config["spark.executor.cores"]).toBe("2");
 const resources = await call("/vector/api/resolve-resource-config","POST",{sparkProfiles:[name]});
 expect(resources.status).toBe(200);
 expect(resources.data.resources).toEqual({cpu:2,memoryMb:2048});
 const batch = await call(`/vector/api/resolve-spark-config/profile/${rid}/execution-mode/BATCH`,"GET");
 expect(batch.status).toBe(200);
 expect(batch.data.config["spark.executor.cores"]).toBe("6");
 const overridden = await call(`/vector/api/resolve-spark-config-with-overrides/profile/${rid}`,"POST",{executionMode:"INTERACTIVE",sparkProfiles:[name],overrides:{"spark.executor.cores":"9"}});
 expect(overridden.status).toBe(200);
 expect(overridden.data.config["spark.executor.cores"]).toBe("9");
 const inheritedOverride = await call(`/vector/api/resolve-spark-config-with-overrides/profile/${rid}`,"POST",{executionMode:"BATCH",overrides:{"spark.sql.shuffle.partitions":"200"}});
 expect(inheritedOverride.status).toBe(200);
 expect(inheritedOverride.data.config).toMatchObject({"spark.executor.cores":"6","spark.executor.memory":"2g","spark.sql.shuffle.partitions":"200"});
 expect((await call(`/vector/api/resolve-spark-config/profile/${rid}/execution-mode/INTERACTIVE`,"GET")).data.config["spark.executor.cores"]).toBe("2");
 const workbook = await call("/vector/api/workbooks","POST",{name,parentFolderRid:"ri.compass.main.folder.0"},vector);
 expect(workbook.status).toBe(200);
 const wrid = workbook.data.workbook.rid;
 expect((await call(`/vector/api/workbooks/${wrid}/branches/master/profile`,"POST",{profileRid:rid},vector)).status).toBe(204);
 const fromBranch = await call(`/vector/api/resolve-spark-config/workbook/${wrid}/branch/master/execution-mode/BATCH`,"GET");
 expect(fromBranch.status).toBe(200);
 expect(fromBranch.data).toEqual(batch.data);
 const alternativeName = `alternative-${crypto.randomUUID()}`;
 await saveSparkProfile({name:alternativeName,rid:`ri.spark.main.profile.${alternativeName}`,family:"test",overrides:[{key:"spark.executor.cores",value:"12"}]});
 const alternative = await call("/vector/api/profiles","POST",{sparkConfig:{type:"profiles",profiles:{sparkProfiles:[alternativeName]}}},vector);
 const branchWithOverride = await call(`/vector/api/resolve-spark-config/workbook/${wrid}/branch/master/execution-mode/BATCH?profileOverride=${encodeURIComponent(alternative.data.rid)}`,"GET");
 expect(branchWithOverride.status).toBe(200);
 expect(branchWithOverride.data.config["spark.executor.cores"]).toBe("12");
 expect((await call(`/vector/api/resolve-spark-config/workbook/${wrid}/branch/master/execution-mode/BATCH`,"GET")).data).toEqual(batch.data);
 expect((await call(`/vector/api/resolve-spark-config/workbook/${wrid}/branch/master/execution-mode/BATCH?profileOverride=missing`,"GET")).status).toBe(404);
 await saveSparkProfile({name,rid:`ri.spark.main.profile.${name}`,family:"test",overrides:[{key:"spark.executor.cores",value:"3"}]});
 expect((await call("/vector/api/resolve-spark-config","POST",{sparkProfiles:[name]})).data.config["spark.executor.cores"]).toBe("3");
 expect((await call("/vector/api/resolve-spark-config","POST",{sparkProfiles:["absent"]})).status).toBe(404);
});

test("router dispatches all VectorSparkConfigService routes ahead of vector fallback",async()=>{
 const first = `routed-first-${crypto.randomUUID()}`;
 const second = `routed-second-${crypto.randomUUID()}`;
 await saveSparkProfile({name:first,rid:`ri.spark.main.profile.${first}`,family:"test",overrides:[{key:"spark.executor.cores",value:"4"},{key:"spark.executor.memory",value:"4g"}]});
 await saveSparkProfile({name:second,rid:`ri.spark.main.profile.${second}`,family:"test",overrides:[{key:"spark.executor.cores",value:"8"},{key:"spark.executor.memory",value:"8g"}]});
 const profile = await routed("/vector/api/profiles","POST",{sparkConfig:{type:"profiles",profiles:{sparkProfiles:[first]}}});
 const profileRid = profile.rid as string;
 expect((await routed("/vector/api/resolve-spark-config","POST",{sparkProfiles:[first]})).config["spark.executor.cores"]).toBe("4");
 expect((await routed("/vector/api/resolve-spark-config","POST",{sparkProfiles:[second]})).config["spark.executor.cores"]).toBe("8");
 expect((await routed("/vector/api/resolve-resource-config","POST",{sparkProfiles:[first]})).resources).toEqual({cpu:4,memoryMb:4096});
 expect((await routed("/vector/api/resolve-resource-config","POST",{sparkProfiles:[second]})).resources).toEqual({cpu:8,memoryMb:8192});
 expect(await routed("/vector/api/resolve-resource-config","POST",{sparkProfiles:[42]},400)).toMatchObject({errorCode:"INVALID_ARGUMENT"});
 expect((await routed(`/vector/api/resolve-spark-config/profile/${profileRid}/execution-mode/INTERACTIVE`)).config["spark.executor.cores"]).toBe("4");
 expect((await routed(`/vector/api/resolve-spark-config-with-overrides/profile/${profileRid}`,"POST",{overrides:{"spark.executor.cores":"10"}})).config["spark.executor.cores"]).toBe("10");
 const workbook = await routed("/vector/api/workbooks","POST",{name:first,parentFolderRid:"ri.compass.main.folder.0"});
 const workbookRid = workbook.workbook.rid as string;
 await routed(`/vector/api/workbooks/${workbookRid}/branches/master/profile`,"POST",{profileRid},204);
 expect((await routed(`/vector/api/resolve-spark-config/workbook/${workbookRid}/branch/master/execution-mode/INTERACTIVE`)).config["spark.executor.cores"]).toBe("4");
});
