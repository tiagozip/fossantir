import { expect, test } from "bun:test";
import { BYPASS_MARKING, setUserFacts } from "../lib/rlp-eval";
import { kvGet } from "../db";
import { me, schemaOf, txnsOf } from "../lib/store";
import { conjureRequest } from "./helpers/conjure-request";

const base = "/row-level-policy-service/api";
const dataset = "ri.foundry.main.dataset.airports";
const send = (method: string, path: string, body?: unknown) => conjureRequest(method, path.startsWith(`${base}/`) ? path : `${base}${path}`, body);
const body = async (method: string, path: string, payload?: unknown) => {
 const res = await send(method, path, payload);
 expect(res.status).toBeLessThan(300);
 return res.status === 204 ? null : res.json();
};

test("policy CRUD, RID allocation, search and namespace storage", async () => {
 const name = `policy-${crypto.randomUUID()}`;
 const rid = await body("POST", `/policies/rid/${name}`);
 expect(await body("GET", `/policies/${name}/exists`)).toBe(rid);
 const created = await body("POST", `/policies/${name}`, { description: "first", condition: { type: "true", true: {} } });
 expect(created.rid).toBe(rid);
 expect((await body("GET", `/policies/${name}`)).description).toBe("first");
 const listed = await body("GET", "/row-level-policy-service/api/policies");
 expect(listed.policies[name]).toMatchObject({ rid, description: "first" });
 expect((await body("POST", "/search/policies", { searchText: name })).policies.some((p: {name: string}) => p.name === name)).toBe(true);
 const ns = await body("POST", "/row-level-policy-service/api/namespaces", { name });
 expect(ns.rid).toStartWith("ri.row-level-policy-service.main.namespace.");
 expect(ns.name).toBe(name);
 expect((await body("GET", `/namespaces/${ns.rid}`)).name).toBe(name);
 expect((await body("GET", "/row-level-policy-service/api/namespaces")).values).toContainEqual(ns);
 expect((await body("PUT", `/namespaces/${ns.rid}`, { name: "renamed" })).name).toBe("renamed");
 expect((await body("GET", `/namespaces/${ns.rid}`)).name).toBe("renamed");
 await body("DELETE", `/policies/${name}`);
 expect((await send("GET", `/policies/${name}`)).status).toBe(404);
 expect(await body("GET", `/policies/${name}/exists`)).toBeNull();
 expect((await body("GET", "/row-level-policy-service/api/policies")).policies[name]).toBeUndefined();
});

test("dataset and group configuration persists across routes and removal", async () => {
 const group = `group-${crypto.randomUUID()}`;
 await body("PUT", `/datasets/groups/v1/${group}`, { name: group, members: [me.id] });
 expect((await body("GET", `/datasets/groups/v1/${group}`)).members).toEqual([me.id]);
 expect((await body("GET", "/groups")).groups[group].members).toEqual([me.id]);
 await body("PUT", `/datasets/group/${group}`, true);
 expect(await body("GET", `/datasets/group/${group}`)).toBe(true);
 await body("PUT", "/batch/datasets/groups", { [group]: false });
 expect(await body("GET", `/datasets/group/${group}`)).toBe(false);
 const persisted = await kvGet<{ entries: [string, boolean][] }>("row-level-policy-service", "group-enabled");
 expect(persisted?.entries.find(([name]) => name === group)?.[1]).toBe(false);
 const cols = schemaOf(dataset)?.fields.map((f) => f.name) ?? [];
 expect(cols.length).toBeGreaterThan(0);
 await body("PUT", `/datasets/${dataset}`, { defaultColumnPolicy: "missing-policy", nonRestrictedColumns: [cols[0]] });
 const txn = txnsOf(dataset)[0].rid;
 const info = await body("GET", `/dataset/${dataset}/transactions/${txn}/info`);
 expect(info.allowedColumns).toEqual([cols[0]]);
 expect(info.viewType).toBe("PARTIAL");
 expect((await body("GET", `/users/${me.id}/datasets/${dataset}/transactions/${txn}/info`)).allowedColumns).toEqual([cols[0]]);
 expect((await body("POST", `/views/users/${me.id}/datasets/${dataset}`)).allowedColumns).toEqual([cols[0]]);
 expect((await body("POST", `/views/datasets/${dataset}/transactions/${txn}/permissioned`)).allowedColumns).toEqual([cols[0]]);
 await body("POST", `/datasets/remove/${dataset}`);
 expect((await body("GET", `/dataset/${dataset}/transactions/${txn}/info`)).allowedColumns).toEqual(cols);
});

test("user policy views respond to policy conditions and batch requests", async () => {
 const allowed = `allow-${crypto.randomUUID()}`;
 const denied = `deny-${crypto.randomUUID()}`;
 await body("POST", `/policies/${allowed}`, { condition: { type: "true" } });
 await body("POST", `/policies/${denied}`, { condition: { type: "false" } });
 const view = await body("POST", `/views/users/${me.id}`);
 expect(view.allowedPolicies).toContain(allowed);
 expect(view.allowedPolicies).not.toContain(denied);
 expect((await body("GET", `/views/users/${me.id}/allowed-policies`)).allowedPolicies).toContain(allowed);
 expect((await body("POST", "/batch/views/users/allowed-policies", [me.id]))[me.id].allowedPolicies).not.toContain(denied);
 const compared = await body("POST", "/views/compare", { userIds: [me.id, me.id] });
 expect(compared.equal).toBe(true);
 expect(compared.commonAllowedPolicies).toContain(allowed);
 expect(await body("GET", `/users/${me.id}/exempt`)).toBe(false);
 expect((await body("POST", "/batch/users/exempt", [me.id]))[me.id]).toBe(false);
 setUserFacts(me.id, { markings: [BYPASS_MARKING] });
 try {
  expect(await body("GET", `/users/${me.id}/exempt`)).toBe(true);
  expect((await body("POST", "/batch/users/exempt", [me.id]))[me.id]).toBe(true);
  expect((await body("GET", `/views/users/${me.id}/allowed-policies`)).allowedPolicies).toContain(denied);
  const different = await body("POST", "/views/compare", { userIds: [me.id, "cddb1cdc-0eff-4dda-a2ff-80c7b405ac00"] });
  expect(different.equal).toBe(false);
 } finally {
  setUserFacts(me.id, { markings: [] });
 }
 await body("DELETE", `/policies/${allowed}`);
 await body("DELETE", `/policies/${denied}`);
 expect((await body("GET", `/views/users/${me.id}/allowed-policies`)).allowedPolicies).not.toContain(allowed);
});
