import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const config = { tabs: [{id:"summary"}], panels: [], objectSetPanels: [], fullWidthView: true };
const call = async (method: string, path: string, payload: unknown = {}, status = /\/(description|publish)$/.test(path) ? 204 : 200) => {
 const url = new URL(`http://localhost/hubble-server/api${path}`);
 const request = new Request(url, {method, headers: {"content-type": "application/json"}, body: JSON.stringify(payload)});
 const response = await dispatch(request, url, url.pathname);
 if (!response) throw new Error(`Unhandled ${path}`);
 expect(response.status).toBe(status);
 return response;
};

test("v7 configurations store, describe, and publish real versions", async () => {
 for (const [base, name] of [["/object-views/v7/configuration/widgets", "Widgets"], ["/object-views/v7/configuration/v2/ri.ontology.main.object-type.gadgets", "Gadgets"]]) {
  const stored = await (await call("PUT", `${base}/store-config`, {config, description:"draft"})).json();
  const version = stored.success.versionMetadata.version;
  await call("PUT", `${base}/${version}/description`, {description:name});
  await call("PUT", `${base}/${version}/publish`);
  const loaded = await (await call("POST", `${base}/${version}/load-config`)).json();
  expect(loaded.config.description).toBe(name);
  expect(loaded.config.publishMetadata.publisherId).toBeTruthy();
 }
});

test("v8 configuration mutations and branch rebase are durable", async () => {
 const base = "/object-views/v8/configuration/reports";
 const stored = await (await call("PUT", `${base}/store-config`, {config})).json();
 const version = stored.success.versionMetadata.version;
 await call("PUT", `${base}/${version}/description`, {description:"Published report"});
 await call("PUT", `${base}/${version}/publish`);
 const main = await (await call("POST", `${base}/${version}/load-config`)).json();
 expect(main.config.description).toBe("Published report");

 const rid = `ri.ontology.main.object-type.${crypto.randomUUID()}`;
 const v2 = `/object-views/v8/configuration/v2/${rid}`;
 const v2stored = await (await call("PUT", `${v2}/store-config`, {config})).json();
 await call("PUT", `${v2}/${v2stored.success.versionMetadata.version}/description`, {description:"RID report"});
 const described = await (await call("POST", `${v2}/${v2stored.success.versionMetadata.version}/load-config`)).json();
 expect(described.config.description).toBe("RID report");
 expect(described.config.configuration).toEqual(config);
 const rebased = await (await call("PUT", `/object-views/v8/configuration/${rid}/rebase/ri.branch.main.feature`, {expectedVersionOnMain:v2stored.success.versionMetadata.version, config:{...config,tabs:[{id:"branch"}]}})).json();
 const branch = await (await call("POST", `${v2}/${rebased.version}/load-config`, {branch:{rid:"ri.branch.main.feature"}})).json();
 expect(branch.config.configuration.tabs).toEqual([{id:"branch"}]);
 expect(branch.config.parent).toBe(v2stored.success.versionMetadata.version);
 const advanced = await (await call("PUT", `${v2}/store-config`, {config: {...config, tabs: [{id: "main-next"}]}})).json();
 const rebase = `/object-views/v8/configuration/${rid}/rebase/ri.branch.main.feature`;
 await call("PUT", rebase, {expectedVersionOnMain: v2stored.success.versionMetadata.version, config}, 409);
 await call("PUT", rebase, {expectedVersionOnMain: advanced.success.versionMetadata.version, config: {...config, tabs: [null]}}, 400);
 await call("PUT", `/object-views/v8/configuration/${rid}/rebase/main`, {expectedVersionOnMain: advanced.success.versionMetadata.version, config}, 400);
 const unchanged = await (await call("POST", `${v2}/load-config`, {branch:{rid:"ri.branch.main.feature"}})).json();
 expect(unchanged.config.versionMetadata.version).toBe(rebased.version);
 expect(unchanged.config.configuration.tabs).toEqual([{id: "branch"}]);
 const latestMain = await (await call("POST", `${v2}/load-config`)).json();
 expect(latestMain.config.versionMetadata.version).toBe(advanced.success.versionMetadata.version);
 expect(latestMain.config.configuration.tabs).toEqual([{id: "main-next"}]);
 const secondRebase = await (await call("PUT", rebase, {expectedVersionOnMain: advanced.success.versionMetadata.version, config: {...config, tabs: [{id: "branch-next"}]}})).json();
 expect(secondRebase.version).toBe(rebased.version + 1);
 const secondBranch = await (await call("POST", `${v2}/${secondRebase.version}/load-config`, {branch:{rid:"ri.branch.main.feature"}})).json();
 expect(secondBranch.config.parent).toBe(advanced.success.versionMetadata.version);
 expect(secondBranch.config.configuration.tabs).toEqual([{id: "branch-next"}]);
 const previousBranch = await (await call("POST", `${v2}/${rebased.version}/load-config`, {branch:{rid:"ri.branch.main.feature"}})).json();
 expect(previousBranch.config.configuration.tabs).toEqual([{id: "branch"}]);
 const otherBranch = "ri.branch.main.other";
 const other = await (await call("PUT", `/object-views/v8/configuration/${rid}/rebase/${otherBranch}`, {expectedVersionOnMain: advanced.success.versionMetadata.version, config})).json();
 expect(other.version).toBe(1);
 const otherConfig = await (await call("POST", `${v2}/${other.version}/load-config`, {branch: {rid: otherBranch}})).json();
 expect(otherConfig.config.configuration).toEqual(config);
});
