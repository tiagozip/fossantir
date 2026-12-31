import { expect, test } from "bun:test";
import { connections, resources } from "../lib/store";
import type { Ctx } from "../router";
import apiGateway from "../services/api-gateway";

const call = async (
	path: string,
	method = "GET",
	data: unknown = undefined,
) => {
	const url = new URL(`http://localhost${path}`);
	const res = await apiGateway.handle({
		path: url.pathname,
		url,
		method,
		req: new Request(url, { method }),
		body: async () => data,
	} satisfies Ctx);
	expect(res).toBeDefined();
	return res as Response;
};

test("api gateway creates public platform model resources", async () => {
	const parentFolderRid = "ri.compass.main.folder.api-gateway-test";
	resources.push({
		rid: parentFolderRid,
		name: "api gateway test",
		type: "compass-folder",
		parent: "ri.compass.main.folder.root",
		createdBy: "test",
		createdAt: new Date().toISOString(),
		updatedAt: new Date().toISOString(),
	});

	const response = await call("/api/v2/models?preview=true", "POST", {
		name: "Forecast model",
		parentFolderRid,
	});
	const model = await response.json();

	expect(response.status).toBe(200);
	expect(model.rid).toStartWith("ri.api-gateway.main.model.");
	expect(model.name).toBe("Forecast model");
	expect(resources.some((resource) => resource.rid === model.rid)).toBe(true);

	const read = await call(`/api/v2/models/${encodeURIComponent(model.rid)}`);
	expect(await read.json()).toMatchObject({
		rid: model.rid,
		name: "Forecast model",
	});
});

test("api gateway creates model studios", async () => {
	const response = await call(
		"/api/v2/models/modelStudios?preview=true",
		"POST",
		{
			name: "Training workspace",
		},
	);
	const studio = await response.json();

	expect(response.status).toBe(200);
	expect(studio.rid).toStartWith("ri.api-gateway.main.model-studio.");
	expect(studio.type).toBe("model-studio");
});

test("api gateway returns connection configuration", async () => {
	connections.push({
		rid: "ri.foundry.main.connection.api-gateway-test",
		name: "warehouse",
		type: "postgres",
		config: { host: "localhost", database: "demo" },
		secretRef: "env:WAREHOUSE_PASSWORD",
	});

	const response = await call(
		"/api/v2/connectivity/connections/ri.foundry.main.connection.api-gateway-test/getConfiguration",
	);
	const config = await response.json();

	expect(response.status).toBe(200);
	expect(config).toEqual({
		connectionRid: "ri.foundry.main.connection.api-gateway-test",
		type: "postgres",
		config: { host: "localhost", database: "demo" },
		secretRef: "env:WAREHOUSE_PASSWORD",
	});
});

test("api gateway echoes live deployment transform input", async () => {
	const response = await call(
		"/api/v2/models/liveDeployments/ri.foundry-ml-live.main.deployment.test/transformJson?preview=true",
		"POST",
		{ input: { rows: [{ value: 1 }] } },
	);
	const result = await response.json();

	expect(response.status).toBe(200);
	expect(result).toEqual({
		output: { rows: [{ value: 1 }] },
		liveDeploymentRid: "ri.foundry-ml-live.main.deployment.test",
		status: "SUCCEEDED",
	});
});
