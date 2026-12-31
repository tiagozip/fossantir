import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const call = async (base: string, method: string, path: string, value?: unknown) => {
	const url = new URL(`http://localhost${base}${path}`);
	const response = await dispatch(new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: method === "GET" ? undefined : JSON.stringify(value ?? {}),
	}), url, url.pathname);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	expect(response.status).toBeGreaterThanOrEqual(200);
	expect(response.status).toBeLessThan(300);
	return response.json();
};

const metadata = (method: string, path: string, value?: unknown) => call("/ai-fde/api", method, path, value);

test("system entity metadata is persisted and load returns it for requested entities", async () => {
	const objectTypeRid = `ri.ontology.main.object-type.metadata-${crypto.randomUUID()}`;
	const linkTypeRid = `ri.ontology.main.link-type.metadata-${crypto.randomUUID()}`;
	await metadata("POST", "/entityMetadata/system/modify", {
		objectTypeSystemEntityMetadata: { [objectTypeRid]: { entityMigrationStatus: { type: "complete" }, marker: "object" } },
		linkTypeSystemEntityMetadata: { [linkTypeRid]: { entityMigrationStatus: { type: "pending" }, marker: "link" } },
		streamingProfileConfigs: { MEDIUM: { parallelism: 4, jobManagerMemory: "2g", taskManagerMemory: "4g" } },
	});
	const loaded = await metadata("POST", "/entityMetadata/load", {
		objectTypes: [{ objectTypeRid }], linkTypes: [{ linkTypeRid }], includeSystemEntityMetadata: true,
	});
	expect(loaded.objectTypes[0].objectTypeSystemEntityMetadata.marker).toBe("object");
	expect(loaded.linkTypes[0].linkTypeSystemEntityMetadata.marker).toBe("link");
	const profiles = await metadata("GET", "/entityMetadata/profile-configs/streaming");
	expect(profiles.streamingProfileConfigs.MEDIUM.parallelism).toBe(4);
});
