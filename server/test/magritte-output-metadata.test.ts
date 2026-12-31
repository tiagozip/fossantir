import { expect, test } from "bun:test";
import { migrate } from "../db";
import svc from "../services/magritte-output-metadata";
await migrate();
const key=crypto.randomUUID();
const call=async(path:string,method:string,input:unknown)=>{
 const url=new URL(`http://localhost${svc.prefix}${path}`);
 const res=await svc.handle({req:new Request(url,{method}),url,path:url.pathname,method,body:async()=>({metadataKey:key,...input as object})});
 expect(res?.status).toBe(200);return res?.json();
};
test("output metadata replaces, patches and bulk loads committed source state",async()=>{
 await call("/source/a/resource/one","PUT",{metadata:{offset:1,old:true}});
 expect(await call("/resource/one","POST",{})).toEqual({sourceId:"a",metadata:{metadata:{offset:1,old:true}}});
 await call("/source/a/resource/one","POST",{metadata:{offset:2}});
 expect((await call("/resource/one","POST",{})).metadata.metadata).toEqual({offset:2,old:true});
 await call("/source/a/resource/one","PUT",{metadata:{offset:3}});
 expect((await call("/resource/one","POST",{})).metadata.metadata).toEqual({offset:3});
 await call("/bulk/source/a","PUT",{metadataByResourceIdentifier:{one:{offset:4},two:{offset:5}}});
 await call("/bulk/source/a","POST",{metadataByResourceIdentifier:{one:{extra:true},two:{offset:6}}});
 expect(await call("/bulk","POST",{resourceIdentifiers:["one","two","missing"]})).toEqual({metadataByResourceIdentifier:{one:{sourceId:"a",metadata:{metadata:{offset:4,extra:true}}},two:{sourceId:"a",metadata:{metadata:{offset:6}}}}});
 await call("/source/b/resource/one","PUT",{metadata:{offset:9}});
 expect((await call("/resource/one","POST",{})).sourceId).toBe("b");
 await call("/resource/one","DELETE",{});
 expect(await call("/resource/one","POST",{})).toBeNull();
 expect((await call("/resource/two","POST",{})).metadata.metadata.offset).toBe(6);
});
