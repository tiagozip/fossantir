import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";

const prefix = "/hubble-server/api";
const objectTypeRest = "ri.ontology.main.object-type.contract-hubble-rest";
const objectType = "ri.ontology.main.object-type.contract-hubble";

beforeAll(async () => {
	await loadServices();
});

const call = async (method: string, path: string, value?: unknown) => {
	const url = new URL(`http://localhost${prefix}${path}`);
	const response = await dispatch(
		new Request(url, {
			method,
			headers: { "content-type": "application/json" },
			body: value === undefined ? undefined : JSON.stringify(value),
		}),
		url,
		url.pathname,
	);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

test("PUT then GET publish-by-default round-trips the flag for an object type", async () => {
	const set = await call(
		"PUT",
		`/object-views/v8/configuration/${objectType}/publish-by-default`,
		false,
	);
	expect(set.status).toBe(200);
	expect(await set.json()).toBe(false);
	const get = await call(
		"GET",
		`/object-views/v8/configuration/${objectType}/publish-by-default`,
	);
	expect(get.status).toBe(200);
	expect(await get.json()).toBe(false);
});

test("v8 publish-by-default v2 round-trips a bare boolean across route variants", async () => {
	const rid = `${objectType}-v2`;
	const path = `/object-views/v8/configuration/v2/${rid}/publish-by-default`;
	const set = await call("PUT", path, false);
	expect(set.status).toBe(200);
	expect(await set.json()).toBe(false);
	const res = await call("GET", path);
	expect(res.status).toBe(200);
	expect(await res.json()).toBe(false);
	const legacy = await call("GET", `/object-views/v8/configuration/${rid}/publish-by-default`);
	expect(await legacy.json()).toBe(false);
});

test("POST has-permissions answers edit and publish maps", async () => {
	for (const path of [
		"/object-views/v8/configuration/has-permissions",
		"/object-views/v8/configuration/v2/has-permissions",
	]) {
		const res = await call("POST", path, { objectTypeRids: [objectType] });
		const body = (await res.json()) as Record<string, unknown>;
		expect(body).toHaveProperty("hasEditPermission");
		expect(body).toHaveProperty("hasPublishPermission");
	}
});

test("GET object-views/profiles lists the configured profiles as groups", async () => {
	const res = await call("GET", "/object-views/profiles");
	const profiles = (await res.json()) as Array<{ groupId: string; name: string }>;
	expect(Array.isArray(profiles)).toBe(true);
	for (const profile of profiles) {
		expect(typeof profile.groupId).toBe("string");
		expect(typeof profile.name).toBe("string");
	}
});

test("GET user-preferences/ping answers pong", async () => {
	const res = await call("GET", "/user-preferences/ping");
	expect(await res.json()).toBe("pong");
});

test("GET user-preferences/global/hasWritePermissions answers a bare boolean", async () => {
	const res = await call("GET", "/user-preferences/global/hasWritePermissions");
	expect(typeof (await res.json())).toBe("boolean");
});

test("GET explorations/layouts/hasGlobalWritePermissions answers a bare boolean", async () => {
	const res = await call("GET", "/explorations/layouts/hasGlobalWritePermissions");
	expect(typeof (await res.json())).toBe("boolean");
});

test("POST get-object-view-rids maps each object type to its object view", async () => {
	const res = await call("POST", "/object-views/v8/configuration/get-object-view-rids", {
		objectTypeRids: [objectType],
	});
	const body = (await res.json()) as Record<string, string>;
	expect(body[objectType]).toMatch(/^ri\.object-view\./);
});

test("GET get-pinned-object returns the object view and object type of a pinned object type", async () => {
	const res = await call(
		"GET",
		`/object-views/v8/configuration/${objectType}/get-pinned-object`,
	);
	expect(res.status).toBe(200);
	const body = (await res.json()) as {
		objectTypeRid: string;
		objectViewRid: string;
	};
	expect(body.objectTypeRid).toBe(objectType);
	expect(body.objectViewRid).toMatch(/^ri\.object-view\./);
});

test("PUT set-pinned-object accepts the pinned object and answers an empty object", async () => {
	const res = await call(
		"PUT",
		`/object-views/v8/configuration/${objectType}/set-pinned-object`,
		{ objectRid: "ri.obj.contract-hubble" },
	);
	expect(res.status).toBe(200);
	expect(await res.json()).toEqual({});
});

test("POST object-views v8 load-config answers a config with its version metadata", async () => {
	const res = await call("POST", `/object-views/v8/configuration/${objectTypeRest}/load-config`, {});
	expect(res.status).toBe(200);
	const body = (await res.json()) as {
		config: {
			configuration: { tabs: unknown[]; panels: unknown[]; fullWidthView: boolean };
			versionMetadata: { version: number };
		};
	};
	expect(Array.isArray(body.config.configuration.tabs)).toBe(true);
	expect(Array.isArray(body.config.configuration.panels)).toBe(true);
	expect(typeof body.config.versionMetadata.version).toBe("number");
});

test("POST object-views v8 load-latest-saved-config answers the same config shape", async () => {
	const res = await call(
		"POST",
		`/object-views/v8/configuration/${objectTypeRest}/load-latest-saved-config`,
		{},
	);
	const body = (await res.json()) as { config: { configuration: { tabs: unknown[] } } };
	expect(Array.isArray(body.config.configuration.tabs)).toBe(true);
});

test("POST object-views v8 module-references answers a moduleReferences array", async () => {
	const body = (await (
		await call("POST", "/object-views/v8/configuration/v2/module-references", {
			objectTypeRids: [],
		})
	).json()) as { moduleReferences: unknown[] };
	expect(Array.isArray(body.moduleReferences)).toBe(true);
});

test("POST object-views v7 has-permissions answers edit and publish maps", async () => {
	const body = (await (
		await call("POST", "/object-views/v7/configuration/has-permissions", {
			objectTypeRids: [objectTypeRest],
		})
	).json()) as Record<string, unknown>;
	expect(body).toHaveProperty("hasEditPermission");
	expect(body).toHaveProperty("hasPublishPermission");
});

test("GET object-views v7 publish-by-default answers a flag", async () => {
	const body = await (
		await call("GET", `/object-views/v7/configuration/${objectTypeRest}/publish-by-default`)
	).json();
	expect(typeof body === "boolean" || typeof body?.publishByDefault === "boolean").toBe(true);
});

test("POST explorations configurations/get answers the exploration config for an object type", async () => {
	const body = (await (
		await call("POST", `/explorations/configurations/get/${objectTypeRest}`, {})
	).json()) as { objectTypeRid: string; enabled: boolean; explorationConfig: unknown };
	expect(body.objectTypeRid).toBe(objectTypeRest);
	expect(typeof body.enabled).toBe("boolean");
	expect(body.explorationConfig).toBeDefined();
});

test("POST explorations layouts/getDefault answers null when no default layout is set", async () => {
	const res = await call("POST", `/explorations/layouts/getDefault/${objectTypeRest}`, {});
	expect(await res.json()).toBeNull();
});

test("POST explorations getExploration answers a NOT_FOUND error for an unknown object set", async () => {
	const res = await call(
		"POST",
		"/explorations/getExploration/ri.object-set.main.object-set.contract-unknown",
		{},
	);
	expect(res.status).toBe(404);
	expect(await res.json()).toEqual({
		errorCode: "NOT_FOUND",
		errorName: "Explorations:ExplorationNotFound",
		errorInstanceId: expect.any(String),
		parameters: {},
	});
});

test("POST explorations comparisons/get answers a NOT_FOUND error for an unknown comparison", async () => {
	const res = await call(
		"POST",
		"/explorations/comparisons/get/ri.hubble.main.comparison.contract-unknown",
		{},
	);
	expect(res.status).toBe(404);
	expect(await res.json()).toEqual({
		errorCode: "NOT_FOUND",
		errorName: "Hubble:ComparisonViewNotFound",
		errorInstanceId: expect.any(String),
		parameters: {},
	});
});

test("POST insight workbook-stash recents by-workbook/drop answers an empty object", async () => {
	const res = await call("POST", "/insight/workbook-stash/recents/by-workbook/drop", {
		workbookRids: [],
	});
	expect(res.status).toBe(200);
	expect(await res.json()).toEqual({});
});
