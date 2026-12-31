import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const call = async (method: string, path: string, value?: unknown) => {
	const url = new URL(`http://localhost/magritte-coordinator/api${path}`);
	const response = await dispatch(new Request(url, {
		method, headers: { "content-type": "application/json" },
		body: value === undefined ? undefined : JSON.stringify(value),
	}), url, url.pathname);
	if (!response) throw new Error(`unhandled ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};

test("managed source discovery reads persisted installations and connector schemas", async () => {
	const rid = await call("POST", "/source-store/source/v3", { name: "tiny", sourceType: "postgres" });
	const plugins = await call("GET", "/managed-sources/sources");
	expect(plugins.postgres.name.toLowerCase()).toContain("postgres");
	const metadata = await call("GET", "/managed-sources/sources/metadata");
	expect(metadata.postgres.installedSources).toContain(rid);
	expect(metadata.postgres.fields.some((field: { key: string }) => field.key === "connectionString")).toBe(true);
	const manifest = await call("GET", "/managed-sources/sources/postgres/manifest");
	expect(manifest.installedSources).toContain(rid);
	expect(manifest.fields.some((field: { key: string; required: boolean }) => field.key === "host" && field.label === "Host")).toBe(true);
	expect(manifest.sections[0].fields).toContain("host");
});
