import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { userContext } from "../lib/current-user";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";
import { installationByRid } from "../services/marketplace-install";

await loadServices();

const call = async (method: string, path: string, input?: unknown) => {
 const url = new URL(path, "http://localhost");
 const response = await dispatch(new Request(url, { method, body: input === undefined ? undefined : JSON.stringify(input) }), url, url.pathname);
 if (!(response instanceof Response)) throw new Error(`unhandled ${path}`);
 return response;
};

test("automatic upgrade status resumes an installed block set and respects settings", async () => {
 const registered = await call("POST", "/marketplace/api/block-set-installation/register", { marketplaceRid: "ri.marketplace.main.marketplace.demo", blockSetId: "flight-operations", installationSuffix: crypto.randomUUID() });
 expect(registered.status).toBe(200);
 const { installationRid } = await registered.json();
 const statusPath = `/marketplace/api/automation/status/block-set-installations/${installationRid}`;
 const settingsPath = `/marketplace/api/automation/settings/block-set-installations/${installationRid}`;
 const initial = await call("GET", statusPath);
 expect(initial.status).toBe(200);
 expect((await initial.json()).status.failedConstraints.constraintFailures).toEqual([{ type: "automationDisabled", automationDisabled: {} }]);
 expect((await call("POST", `/marketplace/api/automation/status/block-set-installations/${installationRid}/resume`)).status).toBe(204);
 const resumed = await call("GET", statusPath);
 expect(resumed.status).toBe(200);
 expect((await resumed.json()).status.type).toBe("processing");
 expect(await kvGet("installation-automation-settings", installationRid)).toMatchObject({ isAutoUpgradeEnabled: true, automaticUpgradesEnabled: true });
 expect(await kvGet("installation-automation-status", installationRid)).toMatchObject({ resumedAt: expect.any(String) });
 expect((await (await call("GET", settingsPath)).json()).settings.isAutoUpgradeEnabled).toBe(true);
 expect((await call("PUT", settingsPath, { settings: { isAutoUpgradeEnabled: false } })).status).toBe(200);
 expect((await (await call("GET", statusPath)).json()).status.type).toBe("failedConstraints");
 expect((await call("GET", `/marketplace/api/automation/status/block-set-installations/${installationRid}-missing`)).status).toBe(404);
});

test("resuming upgrades needs write access to the installation project", async () => {
 const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
 const [owner, viewer] = await Promise.all(["owner", "viewer"].map((name) => createUser({ username: `upgrades-${name}-${crypto.randomUUID()}` })));
 const projectRid = `ri.compass.main.folder.${crypto.randomUUID()}`;
 const stamp = new Date().toISOString();
 resources.push({ rid: projectRid, name: projectRid, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: owner.id, createdAt: stamp, updatedAt: stamp });
 state.roleGrants[projectRid] = [
  { role: "compass:manage", principal: { type: "USER", id: owner.id } },
  { role: "compass:view", principal: { type: "USER", id: viewer.id } },
 ];
 const as = (user: { id: string; username: string }) => ({ id: user.id, username: user.username, displayName: user.username, email: "", isAdmin: false });
 const registered = await call("POST", "/marketplace/api/block-set-installation/register", { marketplaceRid: "ri.marketplace.main.marketplace.demo", blockSetId: "flight-operations", installationSuffix: crypto.randomUUID() });
 const { installationRid } = await registered.json();
 const installation = installationByRid(installationRid);
 if (!installation) throw new Error("installation was not registered");
 installation.projectRid = projectRid;
 const resume = `/marketplace/api/automation/status/block-set-installations/${installationRid}/resume`;
 process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
 try {
  expect((await userContext.run(as(viewer), () => call("POST", resume))).status).toBe(403);
  expect(await kvGet("installation-automation-settings", installationRid)).toBeUndefined();
  expect((await userContext.run(as(owner), () => call("POST", resume))).status).toBe(204);
 } finally {
  if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
  else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
 }
});
