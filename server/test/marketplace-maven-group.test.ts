import { expect, test } from "bun:test";
import { pg } from "../db";
import { dispatch, loadServices } from "../router";

await loadServices();

const call = async (path: string, method: string, payload?: unknown) => {
 const url = new URL(`http://localhost/marketplace/api${path}`);
 const response = await dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, body: payload === undefined ? undefined : JSON.stringify(payload) }), url, url.pathname);
 if (!response) throw new Error(`Unhandled ${path}`);
 return {status: response.status, data: response.status === 204 ? null : await response.json()};
};

test("maven groups persist, validate uniqueness and resolve their marketplace", async () => {
 const rid = `test-marketplace-${crypto.randomUUID()}`;
 const other = `test-marketplace-${crypto.randomUUID()}`;
 const group = `org.test.g${crypto.randomUUID().replaceAll("-", "")}`;
 const path = `/marketplace-maven-group/${rid}/maven-group`;
 try {
  expect((await call(`/marketplace-maven-group/${rid}/maven-group/validate`, "POST", {mavenGroup: group})).data.type).toBe("success");
  expect((await call(path, "PUT", {mavenGroup: group})).status).toBe(204);
  expect((await call(path, "GET")).data).toEqual({mavenGroup: group});
  expect((await call(path, "PUT", {mavenGroup: "invalid/group"})).status).toBe(400);
  expect((await call(path, "GET")).data).toEqual({mavenGroup: group});
  expect((await call("/marketplace-maven-group/marketplace-rid-for-maven-group", "POST", {})).status).toBe(400);
  expect((await call(`/marketplace-maven-group/${other}/maven-group/validate`, "POST", {mavenGroup: group})).data.failure.type).toBe("groupAlreadyUsed");
  expect((await call(`${path}/validate`, "POST", {mavenGroup: "bad/group"})).data.failure.type).toBe("groupMalformed");
  expect((await call(`/marketplace-maven-group/${other}/maven-group`, "PUT", {mavenGroup: group})).status).toBe(400);
  expect((await call(`/marketplace-maven-group/${other}/maven-group`, "GET")).data).toEqual({});
  expect((await call(path, "GET")).data).toEqual({mavenGroup: group});
  expect((await call("/marketplace-maven-group/marketplace-rid-for-maven-group", "POST", group)).data).toBe(rid);
  expect((await call(path, "PUT", {mavenGroup: `${group}.changed`})).status).toBe(204);
  expect((await call(path, "GET")).data.mavenGroup).toBe(`${group}.changed`);
  expect((await call("/marketplace-maven-group/marketplace-rid-for-maven-group", "POST", group)).data).toBeNull();
  expect((await call(`/marketplace-maven-group/${other}/maven-group`, "PUT", {mavenGroup: group})).status).toBe(204);
  expect((await call("/marketplace-maven-group/marketplace-rid-for-maven-group", "POST", group)).data).toBe(other);
  expect((await call("/marketplace-maven-group/marketplace-rid-for-maven-group", "POST", `${group}.changed`)).data).toBe(rid);
 } finally {
  await pg`delete from marketplace_maven_groups where marketplace_rid in (${rid}, ${other})`;
 }
});

test("validation permits an existing owner without reserving a candidate group", async () => {
 const rid = crypto.randomUUID();
 const other = crypto.randomUUID();
 const group = `org.test.g${crypto.randomUUID().replaceAll("-", "")}`;
 const candidate = `${group}.candidate`;
 const path = `/marketplace-maven-group/${rid}/maven-group`;
 try {
  expect((await call(path, "PUT", { mavenGroup: group })).status).toBe(204);
  expect((await call(`${path}/validate`, "POST", { mavenGroup: group })).data.type).toBe("success");
  expect((await call(`${path}/validate`, "POST", { mavenGroup: candidate })).data.type).toBe("success");
  expect((await call(path, "GET")).data).toEqual({ mavenGroup: group });
  expect((await call("/marketplace-maven-group/marketplace-rid-for-maven-group", "POST", candidate)).data).toBeNull();
  expect((await call(`/marketplace-maven-group/${other}/maven-group`, "PUT", { mavenGroup: candidate })).status).toBe(204);
  expect((await call("/marketplace-maven-group/marketplace-rid-for-maven-group", "POST", candidate)).data).toBe(other);
 } finally {
  await pg`delete from marketplace_maven_groups where marketplace_rid in (${rid}, ${other})`;
 }
});

test("concurrent maven assignments preserve a single owner", async () => {
 const rids = [crypto.randomUUID(), crypto.randomUUID()];
 const group = `org.test.g${crypto.randomUUID().replaceAll("-", "")}`;
 try {
  const results = await Promise.all(rids.map((rid) => call(`/marketplace-maven-group/${rid}/maven-group`, "PUT", { mavenGroup: group })));
  expect(results.filter((result) => result.status === 204)).toHaveLength(1);
  expect(results.filter((result) => result.status === 400 || result.status === 409)).toHaveLength(1);
  const owner = rids[results.findIndex((result) => result.status === 204)];
  expect((await call("/marketplace-maven-group/marketplace-rid-for-maven-group", "POST", group)).data).toBe(owner);
  const stored = await pg`select marketplace_rid from marketplace_maven_groups where maven_group = ${group}`;
  expect(stored.map((row) => row.marketplace_rid)).toEqual([owner]);
 } finally {
  await pg`delete from marketplace_maven_groups where maven_group = ${group}`;
 }
});
