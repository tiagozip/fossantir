import { expect, test } from "bun:test";
import { registerExtract } from "../services/magritte-coordinator";
import { conjureRequest as call } from "./helpers/conjure-request";

test("affected syncs belong only to the requested source and are classified by streaming config", async () => {
 const source = await (await call("POST","/magritte-coordinator/api/sources",{name:"SAP",sourceType:"sap-odata"})).json();
 const second = await (await call("POST","/magritte-coordinator/api/sources",{name:"Unrelated",sourceType:"sap-odata"})).json();
 const add = (rid:string, sourceRid:string, streaming:boolean) => registerExtract({rid,name:rid,sourceRid,datasetRid:"ri.foundry.main.dataset.orders",tableName:"orders",createdAt:new Date().toISOString(),runner:{kind:"sap-odata",mode:"snapshot",config:{streaming}}});
 add("batch-test",source.rid,false);
 add("stream-test",source.rid,true);
 add("other-test",second.rid,false);
 const stream = await (await call("POST","/magritte-coordinator/api/streaming/extract", {sourceRid: source.rid})).json();
 const path = `/magritte-coordinator/api/interventions/sap-odata/sources/${source.rid}/affected-syncs`;
 const first = await call("GET",path);
 expect(first.status).toBe(200);
 expect(await first.json()).toEqual({batchExtractRids:["batch-test"],streamingExtractRids:["stream-test", stream]});
 expect(await (await call("GET",`/magritte-coordinator/api/interventions/sap-odata/sources/${second.rid}/affected-syncs`)).json()).toEqual({batchExtractRids:["other-test"],streamingExtractRids:[]});
 expect((await call("GET","/magritte-coordinator/api/interventions/sap-odata/sources/missing/affected-syncs")).status).toBe(404);
});
