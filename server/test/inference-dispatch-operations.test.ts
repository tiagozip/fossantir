import { expect, test } from "bun:test";
import service from "../services/foundry-inference";
import { byRid } from "../lib/store";

const count = async (resourceRid: string, limit = 100) => {
 const url = new URL("http://localhost/foundry-inference/api/dispatch-v2/countNumDatasetsToScan");
 const response = await service.handle({url,path:url.pathname,method:"POST",req:new Request(url,{method:"POST"}),body:async()=>({resourceFilter:{resourceLogicalMatchers:[[{matcherType:"INCLUDE",resourceMatcher:{type:"compassMatcher",compassMatcher:{resourceRid}}}]]},limit})});
 if (!response) throw new Error("Unhandled count");
 expect(response.status).toBe(200);
 return (await response.json()).count as number;
};

test("dataset scan count traverses the resource tree and respects its limit", async () => {
 const dataset = "ri.foundry.main.dataset.flights";
 expect(byRid(dataset)?.type).toBe("dataset");
 expect(await count(dataset)).toBe(1);
 expect(await count("ri.unknown.main.folder.absent")).toBe(0);
 const home = "ri.compass.main.folder.home";
 const full = await count(home);
 expect(full).toBeGreaterThan(1);
 expect(await count(home,1)).toBe(1);
});
