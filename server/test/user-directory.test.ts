import { beforeAll, expect, test } from "bun:test";
import { createSession, getUser, lookupSession, savePasskey, setPassword, updateUser } from "../lib/accounts";
import { kvGet } from "../db";
import { fallbackUser, userContext } from "../lib/current-user";
import { enrollmentRid } from "../lib/workspace-settings-store";
import { dispatch, loadServices } from "../router";
import { directoryRid } from "../services/stargate";

beforeAll(loadServices);

const call = async (method: string, path: string, input?: unknown, status = 200) => {
 const url = new URL(`http://localhost${path.startsWith("/control-panel/api/") ? path : `/control-panel/api${path}`}`);
 const req = new Request(url, {
  method,
  headers: { "content-type": "application/json" },
  body: input === undefined ? undefined : JSON.stringify(input),
 });
 const response = await dispatch(req, url, url.pathname);
 if (!response) throw new Error(`unhandled ${method} ${path}`);
 expect(response.status).toBe(status);
 return response.json();
};

test("directory lifecycle persists configuration and accounts", async () => {
 expect(await call("POST", "/control-panel/api/user-directory", { name: "main", enrollmentRid })).toBe(directoryRid);
 expect((await kvGet<{ name: string }>("stargate", "directory"))?.name).toBe("main");
 expect(await call("GET", `/user-directory/enrollment/${enrollmentRid}`)).toEqual([directoryRid]);
 expect(await call("GET", "/user-directory/enrollment/ri.other")).toEqual([]);
 const movedEnrollment = `ri.control-panel.main.enrollment.${crypto.randomUUID()}`;
 expect(await call("POST", "/control-panel/api/user-directory", { name: "renamed", enrollmentRid: movedEnrollment })).toBe(directoryRid);
 expect((await kvGet<{ name: string }>("stargate", "directory"))?.name).toBe("renamed");
 expect(await call("GET", `/user-directory/enrollment/${enrollmentRid}`)).toEqual([]);
 expect(await call("GET", `/user-directory/enrollment/${movedEnrollment}`)).toEqual([directoryRid]);
 await call("POST", "/control-panel/api/user-directory", { name: "main", enrollmentRid });
 const email = `dir-${crypto.randomUUID().slice(0, 8)}@example.com`;
 expect(await call("PUT", `/user-directory/${directoryRid}/is-email-available`, { email })).toBe(true);
 expect((await call("PUT", `/user-directory/${directoryRid}/check-email`, { email: "not-an-email" })).isAvailable).toBe("INVALID");
 await call("POST", `/user-directory/${directoryRid}/user`, { email: "not-an-email" }, 400);
 const before = await call("GET", `/user-directory/${directoryRid}/quotas`);
 const rid = await call("POST", `/user-directory/${directoryRid}/user`, { email, givenName: "Dana", familyName: "Lee" });
 expect(rid).toStartWith("ri.stargate..user.");
 expect((await call("GET", `/user-directory/${directoryRid}/quotas`)).maxUsers.usage.exact.usage).toBe(before.maxUsers.usage.exact.usage + 1);
 expect(await call("PUT", `/user-directory/${directoryRid}/is-email-available`, { email: email.toUpperCase() })).toBe(false);
 expect((await call("PUT", `/user-directory/${directoryRid}/check-email`, { email })).isAvailable).toBe("IN_USE");
 expect((await call("GET", `/user-directory/${directoryRid}/user`)).map((u: { userDirectoryUserRid: string }) => u.userDirectoryUserRid)).toContain(rid);
 expect((await call("GET", `/user-directory/${directoryRid}/export`)).some((u: { email: string }) => u.email === email)).toBe(true);
 const actual = { ...fallbackUser, id: rid.replace("ri.stargate..user.", "") };
 expect((await userContext.run(actual, () => call("GET", "/user-directory/user"))).multipassUserId).toBe(actual.id);
 await updateUser(actual.id, { roles: ["support"] });
 expect(await userContext.run(actual, () => call("GET", "/user-directory/is-palantir-user"))).toEqual({ isPalantirUser: true });
 await updateUser(actual.id, { roles: [] });
 expect(await userContext.run(actual, () => call("GET", "/user-directory/is-palantir-user"))).toEqual({ isPalantirUser: false });
 const renamedEmail = `renamed-${email}`;
 await call("PUT", `/user-directory/user/${rid}`, { email: renamedEmail });
 expect((await call("GET", `/user-directory/user/${rid}`)).email).toBe(renamedEmail);
 expect(await call("PUT", `/user-directory/${directoryRid}/is-email-available`, { email })).toBe(true);
 expect((await call("PUT", `/user-directory/${directoryRid}/check-email`, { email: renamedEmail })).isAvailable).toBe("IN_USE");
 await call("PUT", `/user-directory/user/${rid}`, { email, givenName: "Dina" });
 expect((await call("GET", `/user-directory/user/${rid}`)).givenName).toBe("Dina");
 await call("PUT", `/user-directory/${directoryRid}/user/${rid}/set-enabled-status`, { enabled: false });
 expect((await call("GET", `/user-directory/user/${rid}`)).state).toBe("USER_DISABLED");
 await call("PUT", `/user-directory/${directoryRid}/user/${rid}/set-enabled-status`, { enabled: "no" }, 400);
 await call("PUT", `/user-directory/${directoryRid}/user/${rid}/set-enabled-status`, { enabled: true });
 for (const path of [
  `/user-directory/${directoryRid}/user/${rid}/reset-account`,
  `/user-directory/${directoryRid}/user/${rid}/privileged-reset-account`,
 ]) {
  await setPassword(actual.id, "temporary test password 123");
  const session = await createSession(actual.id, "127.0.0.1", "test");
  expect((await getUser(actual.id))?.hasPassword).toBe(true);
  expect(await call("POST", path)).toEqual({});
  expect((await getUser(actual.id))?.hasPassword).toBe(false);
  expect(await lookupSession(session.id)).toBeUndefined();
 }
 await call("DELETE", `/user-directory/user/${rid}`);
 expect((await call("GET", `/user-directory/${directoryRid}/export`)).some((u: { email: string }) => u.email === email)).toBe(false);
 expect((await call("GET", `/user-directory/${directoryRid}/quotas`)).maxUsers.usage.exact.usage).toBe(before.maxUsers.usage.exact.usage);
 expect(await call("PUT", `/user-directory/${directoryRid}/is-email-available`, { email })).toBe(true);
 expect((await call("GET", `/user-directory/user/${rid}`, undefined, 404)).errorName).toBe("ControlPanel:NotFound");
 expect((await call("GET", "/user-directory/ri.stargate..user-directory.missing/quotas", undefined, 404)).errorName).toBe("ControlPanel:NotFound");
 const sibling = new URL("http://localhost/control-panel/api/user-directory/zz-no-such-route-7f3a/leaf");
 expect(await dispatch(new Request(sibling), sibling, sibling.pathname)).toBeUndefined();
});

test("passkeys can be listed, renamed and deleted", async () => {
 const email = `pk-${crypto.randomUUID().slice(0, 8)}@example.com`;
 const rid = await call("POST", `/user-directory/${directoryRid}/user`, { email, givenName: "Pat" });
 const passkeyId = `pk-${crypto.randomUUID()}`;
 await savePasskey({ id: passkeyId, userId: rid.replace("ri.stargate..user.", ""), publicKey: new Uint8Array([1]), counter: 0, transports: [], name: "laptop" });
 expect((await call("GET", `/user-directory/user/${rid}/passkeys`))[0].description).toBe("laptop");
 await call("PUT", `/user-directory/user/${rid}/passkey`, { passkeyId, description: "desk" });
 expect((await call("GET", `/user-directory/user/${rid}/passkeys`))[0].description).toBe("desk");
 await call("PUT", `/user-directory/user/${rid}/passkey`, { passkeyId, description: "" }, 400);
 expect((await call("GET", `/user-directory/user/${rid}/passkeys`))[0].description).toBe("desk");
 await call("DELETE", `/user-directory/user/${rid}/passkey`, { passkeyId });
 expect(await call("GET", `/user-directory/user/${rid}/passkeys`)).toEqual([]);
 await call("DELETE", `/user-directory/user/${rid}/passkey`, { passkeyId }, 404);
 await call("DELETE", `/user-directory/user/${rid}`);
});

test("migration status, current user and permissions", async () => {
 await call("PUT", `/user-directory/${directoryRid}/migration-status`, "IN_PROGRESS");
 expect(await call("GET", `/user-directory/${directoryRid}/migration-status`)).toBe("IN_PROGRESS");
 expect(await call("GET", `/user-directory/${directoryRid.split(".").at(-1)}/migration-status`)).toBe("IN_PROGRESS");
 await call("PUT", `/user-directory/${directoryRid}/migration-status`, "BOGUS", 400);
 await call("PUT", `/user-directory/${directoryRid}/migration-status`, "COMPLETE");
 expect(await call("GET", `/user-directory/${directoryRid}/migration-status`)).toBe("COMPLETE");
 expect(await call("GET", "/user-directory/is-palantir-user")).toEqual({ isPalantirUser: false });
 const nonAdmin = { ...fallbackUser, id: "not-a-user", isAdmin: false };
 expect(await userContext.run(nonAdmin, () => call("GET", "/user-directory/user"))).toBeNull();
 await userContext.run(nonAdmin, () => call("GET", `/user-directory/${directoryRid}/user`, undefined, 403));
 expect(await userContext.run(nonAdmin, () => call("GET", "/user-directory/is-palantir-user"))).toEqual({ isPalantirUser: false });
});

test("a signed-in user manages only their own account and passkeys", async () => {
 const add = async () => {
  const email = `self-${crypto.randomUUID().slice(0, 8)}@example.com`;
  return { email, rid: await call("POST", `/user-directory/${directoryRid}/user`, { email, givenName: "Sam" }) as string };
 };
 const own = await add();
 const other = await add();
 const id = own.rid.replace("ri.stargate..user.", "");
 const passkeyId = `pk-${crypto.randomUUID()}`;
 await savePasskey({ id: passkeyId, userId: id, publicKey: new Uint8Array([1]), counter: 0, transports: [], name: "phone" });
 await call("PUT", `/user-directory/${directoryRid}/migration-status`, "FAILED");
 await userContext.run({ ...fallbackUser, id, isAdmin: false }, async () => {
  expect((await call("GET", `/user-directory/user/${own.rid}`)).email).toBe(own.email);
  await call("PUT", `/user-directory/user/${own.rid}/passkey`, { passkeyId, description: "tablet" });
  expect((await call("GET", `/user-directory/user/${own.rid}/passkeys`))[0].description).toBe("tablet");
  await call("DELETE", `/user-directory/user/${own.rid}/passkey`, { passkeyId });
  expect(await call("GET", `/user-directory/user/${own.rid}/passkeys`)).toEqual([]);
  expect(await call("GET", `/user-directory/${directoryRid}/migration-status`)).toBe("FAILED");
  await call("PUT", `/user-directory/${directoryRid}/migration-status`, "COMPLETE", 403);
  await call("GET", `/user-directory/user/${other.rid}`, undefined, 403);
  await call("GET", `/user-directory/user/${other.rid}/passkeys`, undefined, 403);
  await call("PUT", `/user-directory/user/${own.rid}`, { givenName: "Max" }, 403);
  await call("DELETE", `/user-directory/user/${own.rid}`, undefined, 403);
 });
 await call("PUT", `/user-directory/user/${own.rid}`, { email: other.email }, 400);
 await call("PUT", `/user-directory/user/${own.rid}`, { email: "broken" }, 400);
 expect((await call("GET", `/user-directory/user/${own.rid}`)).email).toBe(own.email);
 await call("DELETE", `/user-directory/user/${own.rid}`);
 await call("DELETE", `/user-directory/user/${other.rid}`);
});

test("the create user dialog's email check reflects existing accounts", async () => {
 const query = "query CheckEmailQuery($userDirectoryRid: RID!, $organizationRid: RID!, $email: String!) { stargateUserDirectory(rid: $userDirectoryRid) { emailAvailability(organizationRid: $organizationRid, email: $email) { isAvailable organizationHasRuleForEmail } _id } }";
 const check = async (email: string) => {
  const url = new URL("http://localhost/graphql-gateway/api/graphql");
  const variables = { userDirectoryRid: directoryRid, organizationRid: "ri.multipass..organization.fossantir", email };
  const response = await dispatch(new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ operationName: "CheckEmailQuery", query, variables }) }), url, url.pathname);
  const text = (await response?.text()) ?? "";
  return JSON.parse(text.slice(text.indexOf("{")).split("\n")[0]).data.stargateUserDirectory.emailAvailability?.isAvailable;
 };
 const email = `gql-${crypto.randomUUID().slice(0, 8)}@example.com`;
 expect(await check("broken")).toBe("INVALID");
 expect(await check(email)).toBe("AVAILABLE");
 const rid = await call("POST", `/user-directory/${directoryRid}/user`, { email, givenName: "Gail" });
 expect(await check(email.toUpperCase())).toBe("IN_USE");
 expect(await userContext.run({ ...fallbackUser, id: "not-a-user", isAdmin: false }, () => check(email)) ?? null).toBeNull();
 await call("DELETE", `/user-directory/user/${rid}`);
 expect(await check(email)).toBe("AVAILABLE");
});
