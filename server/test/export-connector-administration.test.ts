import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { getCredential } from "../lib/credentials";
import { latest } from "../lib/app-config-store";
import { dispatch, loadServices } from "../router";

const prefix = "/ai-fde/api";
beforeAll(async () => { await loadServices(); });
const call = async (method: string, path: string, value?: unknown) => {
	const url = new URL(`http://localhost${prefix}${path}`);
	const response = await dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, body: value === undefined ? undefined : JSON.stringify(value) }), url, url.pathname);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};

test("connector catalog is derived from registered kinds; instance IDs are unique and persisted", async () => {
	const catalog = await call("GET", "/connector-administration/v1/admin/connectors/configurable");
	expect(catalog.availableConnectors.length).toBeGreaterThan(0);
	expect(catalog.availableConnectors.some((item: { connectorId: string; inputs: Record<string, unknown> }) => item.connectorId === "fossantir.inline-rows" && item.inputs.rows)).toBe(true);
	const first = await call("GET", "/connector-administration/v1/connectors/construct-connector-instance-id");
	const second = await call("GET", "/connector-administration/v1/connectors/construct-connector-instance-id");
	expect(first).not.toBe(second);
	expect((await kvGet<{ value: number }>("export-connector-administration", "instance-sequence"))?.value).toBeGreaterThanOrEqual(2);
});

test("validation derives required fields from the selected connector kind", async () => {
	const exportConnectorInstanceId = crypto.randomUUID();
	const bad = await call("POST", "/connector-administration/v1/connectors/validate-custom-configuration/fossantir.csv-url", { exportConnectorInstanceId, serializedConfiguration: "{}" });
	expect(bad.status).toBe("FAILURE");
	expect(bad.errors.map((error: { field: string }) => error.field)).toEqual(["url"]);
	const good = await call("POST", "/connector-administration/v1/connectors/validate-custom-configuration/fossantir.csv-url", { exportConnectorInstanceId, serializedConfiguration: JSON.stringify({ url: "https://example.invalid/data.csv" }) });
	expect(good).toEqual({ status: "SUCCESS", errors: [] });
	expect((await kvGet<{ valid: boolean }>("export-connector-administration", `validation:${exportConnectorInstanceId}`))?.valid).toBe(true);
});

test("namespace configuration import and export round-trip with connector ID filtering", async () => {
	const namespaceRid = `ri.compass.main.folder.${crypto.randomUUID()}`;
	const config = { connectors: { alpha: { exportConnectorId: "fossantir.csv-url", customConfig: { url: "https://example.invalid/alpha" } }, beta: { exportConnectorId: "fossantir.inline-rows", customConfig: { rows: [{ id: 7 }] } } } };
	const configuredCount = async () => (await call("GET", "/connector-administration/v1/admin/connectors/configurable")).availableConnectors.find((item: { connectorId: string }) => item.connectorId === "fossantir.csv-url").configuredInstanceCount;
	const before = await configuredCount();
	const imported = await call("POST", "/connector-administration/v1/admin/migration/import-config", { namespaces: [{ namespaceRid, controlPanelConfig: config, secrets: { token: "encoded-value" } }] });
	expect(imported.results).toEqual([{ namespaceRid, status: "SUCCESS" }]);
	expect(await configuredCount()).toBe(before + 1);
	const exported = await call("POST", "/connector-administration/v1/admin/migration/export-config", { namespaceRids: [namespaceRid], connectorIds: ["beta"] });
	expect(exported.namespaces).toHaveLength(1);
	expect(exported.namespaces[0].controlPanelConfig.connectors).toEqual({ beta: config.connectors.beta });
	expect(exported.namespaces[0].secrets).toEqual({ token: "encoded-value" });
	const all = await call("POST", "/connector-administration/v1/admin/migration/export-config", { namespaceRids: [namespaceRid], connectorIds: [] });
	expect(all.namespaces[0].controlPanelConfig).toEqual(config);
	expect(latest("externalsystemconnector-controlpanel", `namespace:${namespaceRid}`, "ri.appconfig..externalsystemconnector-controlpanel.config")?.content).toEqual(config);
	expect(getCredential(`export-connector:${namespaceRid}`, "secrets")).toEqual({ token: "encoded-value" });
});
