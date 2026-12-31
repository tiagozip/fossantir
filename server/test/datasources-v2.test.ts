import { expect, test } from "bun:test";
import { kvGet } from "../db";
import slate from "../services/slate";

const call = async (method: string, suffix: string, input?: unknown) => {
	const url = new URL(suffix.startsWith("/slate/api/") ? suffix : `/slate/api${suffix}`, "http://localhost");
	const response = await slate.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => input ?? {} });
	if (!response) throw new Error(`unhandled ${method} ${suffix}`);
	return response;
};

test("DatasourcesV2Service creates parsed service endpoints, isolates namespaces and persists patches", async () => {
	const namespace = "ri.compass.main.folder.0";
	const otherNamespace = "ri.compass.main.folder.home";
	const source = `services:
  Orders:
    base-path: /orders
    endpoints:
      list:
        http: GET /all
      create:
        http:
          method: POST
          path: /new
`;
	const input = { name: "Orders", parentNamespaceRid: namespace, organizationMarkingIds: ["org-demo"], datasourceInformation: { type: "serviceApi", serviceApi: { templateId: "orders-service", conjureYml: [source] } } };
	const response = await call("POST", "/slate/api/datasourceV2", input);
	expect(response.status).toBe(200);
	const created = await response.json();
	expect(created.rid).toMatch(/^ri\.slate\.main\.datasource\./);
	expect(created.datasourceInformation.serviceApi.endpoints).toEqual([
		{ httpMethod: "GET", path: "/orders/all", enabled: true },
		{ httpMethod: "POST", path: "/orders/new", enabled: true },
	]);
	const listed = await (await call("GET", `/datasourceV2/${namespace}`)).json();
	expect(listed.find((item: { rid: string }) => item.rid === created.rid)).toEqual(created);
	const other = await call("GET", `/datasourceV2/${otherNamespace}`);
	expect(other.status).toBe(200);
	expect((await other.json()).some((item: { rid: string }) => item.rid === created.rid)).toBe(false);
	const templates = await call("GET", `/datasourceV2/templates/${namespace}`);
	expect(templates.status).toBe(200);
	expect(await templates.json()).toContainEqual({ id: "orders-service", displayName: "orders-service" });
	const otherTemplates = await call("GET", `/datasourceV2/templates/${otherNamespace}`);
	expect(otherTemplates.status).toBe(200);
	expect(await otherTemplates.json()).not.toContainEqual({ id: "orders-service", displayName: "orders-service" });
	const changed = await call("POST", `/datasourceV2/${created.rid}`, { datasourceInformation: { type: "serviceApi", serviceApi: { endpointPatches: [{ httpMethod: "GET", path: "/orders/all", enabled: false }] } } });
	expect(changed.status).toBe(200);
	const updated = await changed.json();
	expect(updated.datasourceInformation.serviceApi.endpoints[0].enabled).toBe(false);
	expect(updated.datasourceInformation.serviceApi.endpoints[1].enabled).toBe(true);
	expect((await (await call("GET", `/datasourceV2/${namespace}`)).json()).find((item: { rid: string }) => item.rid === created.rid)).toEqual(updated);
	const stored = await kvGet<{ entries: [string, unknown][] }>("slate", "datasources-v2");
	expect(stored?.entries.find(([rid]) => rid === created.rid)?.[1]).toEqual(updated);
	expect((await call("POST", "/datasourceV2", { ...input, parentNamespaceRid: "missing" })).status).toBe(404);
	expect((await call("POST", "/datasourceV2", { ...input, datasourceInformation: { type: "serviceApi", serviceApi: { templateId: "bad", conjureYml: ["a: ["] } } })).status).toBe(400);
	expect((await call("POST", `/datasourceV2/${created.rid}`, { datasourceInformation: { type: "serviceApi", serviceApi: { endpointPatches: [{ enabled: "false" }] } } })).status).toBe(400);
});
