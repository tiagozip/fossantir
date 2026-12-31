import { afterAll, beforeAll, expect, test } from "bun:test";
import { kvGet, kvSet, pg } from "../db";
import { fallbackUser } from "../lib/current-user";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

let previous: unknown;
beforeAll(async () => {
 await loadServices();
 previous = await kvGet("multipass-markings", "state");
});
afterAll(async () => {
 if (previous !== undefined) await kvSet("multipass-markings", "state", previous);
 else await pg`delete from kv where namespace = 'multipass-markings' and key = 'state'`;
});

const call = async (method: string, path: string, body?: unknown) => {
 const url = new URL(path, "http://localhost");
 const response = await dispatch(new Request(url, { method, body: JSON.stringify(body) }), url, url.pathname);
 if (!response?.ok) throw new Error(`${method} ${path}: ${await response?.text()}`);
 return response.json();
};
const expr = (...clauses: string[][]) => ({disjunctiveClauses: clauses});

test("resolve, flatten and compare marking expressions", async () => {
 const a = `m-${crypto.randomUUID()}`, b = `m-${crypto.randomUUID()}`, c = `m-${crypto.randomUUID()}`;
 await kvSet("multipass-markings", "state", { categories: [{id: "choice", categoryType: "DISJUNCTIVE"}], markings: [{id: a, categoryId: "choice", access: [], isDeleted: false}, {id: b, categoryId: "choice", access: [], isDeleted: false}, {id: c, categoryId: "other", access: [fallbackUser.id], isDeleted: false}, {id: "retired", categoryId: "choice", access: [], isDeleted: true}] });
 const combined = expr([a,b].sort(), [c]);
 expect(await call("POST", "/multipass/api/authz/marking-expression/markings", [{markingIds: [a,b,c]}, {markingIds: [b]}])).toEqual([combined, expr([b])]);
 expect(await call("POST", "/multipass/api/authz/marking-expression/markings", [{markingIds: [a, b, "choice", "retired"]}])).toEqual([expr([a,b].sort(), ["choice"])]);
 expect(await call("POST", "/multipass/api/authz/marking-expression/flatten", [{expression: combined}])).toEqual([{markingIds: [a,b,c].sort()}]);
 expect(await call("POST", "/multipass/api/authz/marking-expression/implies", [{source: expr([a]), target: expr([a,b])}, {source: expr([a,b]), target: expr([a])}])).toEqual([true, false]);
 expect(await call("POST", "/multipass/api/authz/marking-expression/union", [{source: expr([a]), target: expr([b])}])).toEqual([expr([a], [b])]);
 expect(await call("POST", "/multipass/api/authz/marking-expression/difference", [{source: expr([a], [c]), target: expr([a])}])).toEqual([expr([c])]);
 expect(await call("POST", "/multipass/api/authz/marking-expression/flatten", [{expression: expr([a,a], [a])}])).toEqual([{markingIds: [a]}]);
 expect(await call("POST", "/multipass/api/authz/marking-expression/implies", [{source: expr([a,b]), target: expr([a])}])).toEqual([false]);
 expect(await call("POST", "/multipass/api/authz/marking-expression/union", [{source: expr([a,b]), target: expr([a])}])).toEqual([expr([a])]);
 expect(await call("POST", "/multipass/api/authz/marking-expression/difference", [{source: expr([a]), target: expr([a])}])).toEqual([expr()]);
 expect(await call("POST", "/multipass/api/authz/marking-expression/implies", [{source: expr(), target: expr([])}, {source: expr([]), target: expr([a])}])).toEqual([false, true]);
 expect(await call("POST", "/multipass/api/authz/marking-expression/union", [{expressions: [expr([a]), expr([])]}])).toEqual([expr([])]);
 const dataset = resources.find((r) => r.type === "dataset");
 if (!dataset) throw new Error("missing dataset");
 const original = dataset.markings;
 dataset.markings = [a,b,c];
 try {
  expect((await call("POST", "/multipass/api/authz/marking-expression/resources", {resources: [dataset.rid]})).markingExpressions[dataset.rid]).toEqual(combined);
 } finally { dataset.markings = original; }
 expect(await call("GET", "/multipass/api/authz/marking-expression")).toEqual(expr([c]));
});
