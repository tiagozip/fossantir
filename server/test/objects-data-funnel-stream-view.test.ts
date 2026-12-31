import {expect,test} from "bun:test";
import {createDatasetAt,commitCsv} from "../lib/dataset-write";
import {objectTypeDefs} from "../lib/store";
import {flushStreams,registerStream,removeStream} from "../lib/streams";
import service from "../services/objects-data-funnel";

const call = async (rid:string,branch="master") => {
 const url = new URL("http://localhost/objects-data-funnel/api/view/currentStreamV3");
 const res = await service.handle({req:new Request(url,{method:"POST"}),url,path:url.pathname,method:"POST",body:async()=>({objectTypes:[{rid,ref:{type:"branch",branch}}]})});
 expect(res?.status).toBe(200);
 return res?.json();
};

test("current stream views resolve the active stream for an ontology backing dataset and branch",async()=>{
 const name = `stream_${crypto.randomUUID().replaceAll("-","")}`;
 const datasetRid = createDatasetAt(`/Home/${name}`);
 commitCsv(datasetRid,"master","SNAPSHOT","id\na\n",[{name:"id",type:"STRING",nullable:false}]);
 const rid = `ri.ontology.main.object-type.${name}`;
 objectTypeDefs.push({id:name,rid,datasetRid,primaryKey:"id",titleProperty:null,displayName:name,pluralDisplayName:name,properties:[{name:"id",type:"STRING",nullable:false}]});
 expect((await call(rid)).views[0].resolved.views).toEqual([]);
 const viewRid = `ri.foundry.main.stream-view.${crypto.randomUUID()}`;
 registerStream({datasetRid,viewRid,branch:"master",createdBy:"test",createdAt:new Date().toISOString(),isActive:true,settings:{}});
 await flushStreams();
 expect((await call(rid)).views[0].resolved.views).toEqual([{datasetRid,viewRid,branch:"master"}]);
 expect((await call(rid,"draft")).views[0].resolved.views).toEqual([]);
 removeStream(viewRid);
 await flushStreams();
 expect((await call(rid)).views[0].resolved.views).toEqual([]);
});
