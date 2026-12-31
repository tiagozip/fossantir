import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connections } from "../lib/store";
import service from "../services/hyperauto";

const call = async (path: string, payload: unknown) => {
 const url = new URL(`http://localhost/hyperauto/api${path}`);
 const response = await service.handle({url,path:url.pathname,method:"POST",req:new Request(url,{method:"POST"}),body:async()=>payload});
 if (!response) throw new Error(`Unhandled ${path}`);
 expect(response.status).toBe(200);
 return response.json();
};

test("integration inputs, exploration and suggestions discover the supplied source", async () => {
 const dir = mkdtempSync(join(tmpdir(),"integration-ops-"));
 const path = join(dir,"source.sqlite");
 const db = new Database(path);
 const rid = `ri.magritte.main.source.${crypto.randomUUID()}`;
 connections.push({rid,name:"Operations source",type:"sqlite",config:{path},secretRef:null});
 const source = {locator:{connectionRid:rid}};
 try {
  db.exec("CREATE TABLE customers (id INTEGER); CREATE TABLE orders (id INTEGER)");
  const inputs = await call("/integration/possible-inputs", {sources:[source]});
  expect(inputs.inputTables.map((t: any)=>t.inputTable.tableName).sort()).toEqual(["customers","orders"]);
  const explored = await call("/source/explore", {sourceLocator:source.locator,query:{type:"search",search:"customer"}});
  expect(explored.tables.map((t: any)=>t.name)).toEqual(["customers"]);
  const suggested = await call("/integration/get-suggestion", {source,useCaseText:"customers",tableSpace:["customers"]});
  expect(suggested.suggestedTables.map((t: any)=>t.tableName)).toEqual(["customers"]);
  db.exec("CREATE TABLE inventory (id INTEGER)");
  const changed = await call("/integration/possible-inputs", {sources:[source]});
  expect(changed.inputTables).toHaveLength(3);
  const exists = await call("/source/explore", {sourceLocator:source.locator,query:{type:"checkIfExists",checkIfExists:["inventory","missing"]}});
  expect(exists.tables.map((t: any)=>t.name)).toEqual(["inventory"]);
 } finally {
  db.close();
  connections.splice(connections.findIndex((c)=>c.rid===rid),1);
  rmSync(dir,{recursive:true,force:true});
 }
});
