import { expect, test } from "bun:test";
import { aiFdeMarkingPresets as presets } from "../services/marking-presets";

const call = async (method: string, path: string, payload: unknown = {}) => {
 const url = new URL(path, "http://localhost");
 const response = await presets.handle({ url, path, method, req: new Request(url, { method }), body: async () => payload });
 if (!response?.ok) throw new Error(`${method} ${path}: ${await response?.text()}`);
 return response.status === 204 ? undefined : response.json();
};

test("marking presets create, update, order, filter by organization and delete", async () => {
 const org = crypto.randomUUID();
 const create = (displayName: string, markingIds: string[]) => call("POST", "/ai-fde/api/authz/marking-presets", { displayName, markingIds, organizationRids: [org] });
 const {markingPresetId: first} = await create("Initial", ["mark-a"]);
 const {markingPresetId: second} = await create("Second", []);
 const batch = () => call("POST", "/ai-fde/api/authz/marking-presets/batch", { markingPresetIds: [first, second] });
 expect((await batch()).markingPresets).toMatchObject([{ id: first, displayName: "Initial", markingIds: ["mark-a"] }, { id: second }]);
 await call("PUT", `/ai-fde/api/authz/marking-presets/${first}`, { displayName: "Changed", markingIds: [], organizationRidsToAdd: [`${org}-new`] });
 expect((await batch()).markingPresets[0]).toMatchObject({ displayName: "Changed", organizationRids: [org, `${org}-new`] });
 await call("POST", "/ai-fde/api/authz/marking-presets/order", { organizationRid: org, markingPresetIdOrdering: [second, first] });
 expect((await call("POST", "/ai-fde/api/authz/marking-presets/organizations", { organizationRids: [org, `${org}-new`] })).markingPresetIds).toEqual({ [org]: [second, first], [`${org}-new`]: [first] });
 expect((await call("POST", "/ai-fde/api/authz/marking-presets/usable", { markingPresetIds: [second] })).markingPresetIds).toEqual([second]);
 await call("DELETE", `/ai-fde/api/authz/marking-presets/${first}`);
 expect((await batch()).markingPresets).toMatchObject([{id: second}]);
 await call("DELETE", `/ai-fde/api/authz/marking-presets/${second}`);
});
