import { beforeAll, expect, test } from "bun:test";
import { readApollo } from "../lib/apollo-store";
import { enrollmentRid } from "../lib/workspace-settings-store";
import { dispatch, loadServices } from "../router";

beforeAll(async () => { await loadServices(); });

const call = async (method: string, path: string, value: unknown = {}) => {
 const url = new URL(path, "http://localhost");
 const response = await dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, ...(method === "GET" ? {} : { body: JSON.stringify(value) }) }), url, url.pathname);
 if (!response) throw new Error(`Unhandled ${method} ${path}`);
 expect(response.status).toBe(200);
 return response.json();
};

test("environment lifecycle persists players, connections and installation plans", async () => {
 const id = `mm-${crypto.randomUUID()}`;
 const space = `space-${crypto.randomUUID()}`;
 const collection = `/ai-fde/api/enrollments/${enrollmentRid}/mm-environments`;
 const path = `/ai-fde/api/enrollments/${enrollmentRid}/mm-environments/${id}`;
 const unconnected = `/ai-fde/api/enrollments/${enrollmentRid}/unconnected-mm-environments`;
 const players = `/ai-fde/api/enrollments/${enrollmentRid}/mm-environments/${id}/players`;
 const spaceEnvironments = `/ai-fde/api/enrollments/${enrollmentRid}/spaces/${space}/mm-environments`;
 const installed = async () => (await call("GET", spaceEnvironments)).find((item: { mmEnvironment: { id: string } }) => item.mmEnvironment.id === id).installationStatus;
 expect(await call("GET", `/ai-fde/api/enrollments/${enrollmentRid}/enabled`)).toBe(true);
 expect(await call("GET", "/ai-fde/api/enrollments/missing/enabled")).toBe(false);
 expect(await call("POST", collection, { mmEnvironmentId: id, displayName: "Alpha", region: "us" })).toMatchObject({ mmEnvironmentId: id, displayName: "Alpha", region: "us" });
 expect(await call("GET", unconnected)).toContainEqual(expect.objectContaining({ id }));
 expect(await call("PUT", path, { displayName: "Beta" })).toMatchObject({ id, displayName: "Beta", region: "us" });
 expect(await call("GET", collection)).toContainEqual(expect.objectContaining({ id, displayName: "Beta" }));
 const hydrate = `/ai-fde/api/enrollments/${enrollmentRid}/mm-environments/${id}/players/hydrate`;
 const player = await call("POST", hydrate, { playerId: "a", flavor: "small" });
 expect(player).toMatchObject({ playerId: "a", flavor: "small", status: "HYDRATED" });
 expect(await call("GET", players)).toEqual([player]);
 expect(await call("POST", `/ai-fde/api/enrollments/${enrollmentRid}/mm-environments/${id}/reconnect/players`)).toMatchObject({ id, connected: true });
 expect(await call("GET", players)).toEqual([expect.objectContaining({ playerId: "a", status: "CONNECTED" })]);
 await call("POST", hydrate, { playerId: "b" });
 expect(await call("POST", `/ai-fde/api/enrollments/${enrollmentRid}/mm-environments/${id}/reconnect/privileged`)).toMatchObject({ id, connected: true });
 expect(await call("GET", players)).toContainEqual(expect.objectContaining({ playerId: "b", status: "CONNECTED" }));
 expect(await call("GET", unconnected)).not.toContainEqual(expect.objectContaining({ id }));
 expect(await installed()).toBe("NOT_INSTALLED");
 const install = await call("POST", `/ai-fde/api/enrollments/${enrollmentRid}/mm-environments/${id}/spaces/${space}/install`, { playerName: "alpha" });
 expect(install.status).toBe("INSTALLED");
 expect(await installed()).toBe("INSTALLED");
 expect((await readApollo()).plans.some((plan) => plan.planRid === install.planRid)).toBe(true);
 const retry = await call("POST", `/ai-fde/api/enrollments/${enrollmentRid}/mm-environments/${id}/spaces/${space}/retry-install`, { playerName: "beta" });
 expect(retry.status).toBe("INSTALLED");
 expect(retry.planRid).not.toBe(install.planRid);
 expect((await readApollo()).entities.find((item) => item.apolloEntityId === `${id}:${space}`)).toMatchObject({ generation: 2, config: { playerName: "beta" } });
 expect(await call("POST", `/ai-fde/api/enrollments/${enrollmentRid}/mm-environments/${id}/spaces/${space}/uninstall`)).toMatchObject({ status: "UNINSTALLED" });
 expect(await installed()).toBe("NOT_INSTALLED");
 expect((await readApollo()).entities.find((item) => item.apolloEntityId === `${id}:${space}`)).toMatchObject({ generation: 3, status: "STOPPED" });
 await call("DELETE", path);
 expect(await call("GET", collection)).not.toContainEqual(expect.objectContaining({ id }));
});
