import { beforeAll, expect, test } from "bun:test";
import { settingsEndpoint } from "../../scripts/operations/settings-endpoints";
import { kvGet } from "../db";
import { fallbackUser, userContext } from "../lib/current-user";
import { loadServices } from "../router";
import control from "../services/control-panel";
import monocle from "../services/monocle";
import notifications from "../services/notifications";
import opus from "../services/opus-server";
import { routedOperationRequest as routed } from "./routed-operation-request";

beforeAll(async () => {
	await loadServices();
});

const call = async (svc: typeof control, method: string, path: string, input?: unknown) => {
 const url = new URL(path.startsWith(svc.prefix) ? `http://localhost${path}` : `http://localhost${svc.prefix}${path}`);
 const response = await svc.handle({req: new Request(url, {method}), url, path: url.pathname, method, body: async () => input});
 if (!response) throw new Error(`unhandled ${path}`);
 expect(response.status).toBeGreaterThanOrEqual(200);
 expect(response.status).toBeLessThan(300);
 return response.status === 204 ? null : response.json();
};

test("user settings inventory binds each service operation to its backend", () => {
 expect(settingsEndpoint("UserSettingsService", "getAllSettings", "/batch/settings")).toBe("notificationsApi");
 expect(settingsEndpoint("UserSettingsService", "getBuilderBlob", "/settings/builder")).toBe("monocleApi");
 expect(settingsEndpoint("UserSettingsService", "putBuilderBlob", "/settings/builder")).toBe("monocleApi");
 expect(settingsEndpoint("UserSettingsService", "addFavorite", "/user-settings/add-favorite/{extensionId}")).toBe("controlPanelApi");
 expect(settingsEndpoint("UserSettingsService", "removeFavorite", "/user-settings/remove-favorite/{extensionId}")).toBe("controlPanelApi");
});

test("favorite settings are isolated by caller and support removal", async () => {
 const other = {...fallbackUser, id: "other-user"};
 await call(control, "PUT", "/user-settings/remove-favorite/monitoring");
 await call(control, "PUT", "/user-settings/remove-favorite/security");
 await call(control, "PUT", "/user-settings/add-favorite/monitoring");
 await call(control, "PUT", "/user-settings/add-favorite/security");
 expect((await call(control, "GET", "/user-settings")).favorites).toEqual(["monitoring", "security"]);
 expect(await kvGet("control-panel-favorites", fallbackUser.id)).toEqual(["monitoring", "security"]);
 expect((await userContext.run(other, () => call(control, "GET", "/user-settings"))).favorites).toEqual([]);
 await call(control, "PUT", "/user-settings/remove-favorite/monitoring");
 expect((await call(control, "GET", "/user-settings")).favorites).toEqual(["security"]);
 expect(await kvGet("control-panel-favorites", fallbackUser.id)).toEqual(["security"]);
});

test("builder blobs persist per user", async () => {
 await call(monocle, "PUT", "/settings/builder", {columns: ["name"], sort: "name"});
 expect(await call(monocle, "GET", "/settings/builder")).toEqual({columns: ["name"], sort: "name"});
 expect(await kvGet("monocle-builder", fallbackUser.id)).toEqual({columns: ["name"], sort: "name"});
 expect(await userContext.run({...fallbackUser, id: "other-user"}, () => call(monocle, "GET", "/settings/builder"))).toBeNull();
});

test("batch notification settings reflect per-user stored settings and delegated writes", async () => {
 const member = {...fallbackUser, id: `member-${crypto.randomUUID()}`, isAdmin: false, roles: []};
 await call(notifications, "POST", "/settings", {emailOff: true});
 const batch = await call(notifications, "POST", "/batch/settings", {userIds: [fallbackUser.id, "other"]});
 expect(batch[fallbackUser.id].emailOff).toBe(true);
 expect(batch.other).toBeNull();
 await call(notifications, "POST", "/settings", {emailOff: false});
 expect((await call(notifications, "POST", "/batch/settings", [fallbackUser.id]))[fallbackUser.id].emailOff).toBe(false);
 await userContext.run(member, async () => {
  await call(notifications, "POST", "/settings", {emailOff: true, customSettings: {digest: "weekly"}});
  const isolated = await call(notifications, "POST", "/batch/settings", {userIds: [member.id, fallbackUser.id]});
  expect(isolated[member.id]).toMatchObject({emailOff: true, customSettings: {digest: "weekly"}});
  expect(isolated[fallbackUser.id]).toBeNull();
 });
 expect((await call(notifications, "POST", "/batch/settings", [fallbackUser.id, member.id]))).toMatchObject({
  [fallbackUser.id]: {emailOff: false},
  [member.id]: {emailOff: true, customSettings: {digest: "weekly"}},
 });
 await call(notifications, "POST", `/settings?onBehalfOf=${encodeURIComponent(member.id)}`, {emailOff: false});
 expect((await call(notifications, "POST", "/batch/settings", [member.id]))[member.id].emailOff).toBe(false);
});

test("monocle user settings persist and remain isolated from other callers", async () => {
 const caller = {...fallbackUser, id: crypto.randomUUID()};
 await userContext.run(caller, async () => {
  await call(monocle, "PUT", "/monocle/api/settings", {settings: {version: "V1", darkMode: true}});
  expect(await call(monocle, "GET", "/monocle/api/settings")).toEqual({settings: {version: "V1", darkMode: true}});
  expect(await kvGet("monocle-user-settings", caller.id)).toEqual({version: "V1", darkMode: true});
 });
 expect(await userContext.run({...fallbackUser, id: crypto.randomUUID()}, () => call(monocle, "GET", "/monocle/api/settings"))).toEqual({settings: {}});
});

test("opus settings persist under each caller and preserve other settings", async () => {
 const caller = {...fallbackUser, id: crypto.randomUUID()};
 await userContext.run(caller, async () => {
  await call(opus, "PUT", "/opus-server/api/config/user", {settings: {units: "METRIC"}});
  expect(await call(opus, "GET", "/opus-server/api/config/user")).toEqual({units: "METRIC"});
  expect(await kvGet("opus-user-settings", caller.id)).toEqual({settings: {units: "METRIC"}});
  await call(opus, "PUT", "/opus-server/api/config/user", {settings: {units: "IMPERIAL"}});
  expect(await call(opus, "GET", "/opus-server/api/config/user")).toEqual({units: "IMPERIAL"});
 });
 expect(await userContext.run({...fallbackUser, id: crypto.randomUUID()}, () => call(opus, "GET", "/opus-server/api/config/user"))).toEqual({});
});

test("router dispatches favorites, builder blobs and batch notification settings", async () => {
 const caller = {...fallbackUser, id: `routed-settings-${crypto.randomUUID()}`};
 await userContext.run(caller, async () => {
  await routed("/control-panel/api/user-settings/add-favorite/network-egress", "PUT");
  expect((await routed("/control-panel/api/user-settings")).favorites).toEqual(["network-egress"]);
  await routed("/control-panel/api/user-settings/remove-favorite/network-egress", "PUT");
  expect((await routed("/control-panel/api/user-settings")).favorites).toEqual([]);
  await routed("/monocle/api/settings/builder", "PUT", {layout: "compact", zoom: 2});
  expect(await routed("/monocle/api/settings/builder")).toEqual({layout: "compact", zoom: 2});
  await routed("/notifications/api/settings", "POST", {emailOff: true});
  expect((await routed("/notifications/api/batch/settings", "POST", {userIds: [caller.id]}))[caller.id]).toMatchObject({
   emailOff: true,
  });
 });
});
