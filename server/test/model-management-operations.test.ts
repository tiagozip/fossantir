import { beforeAll, expect, test } from "bun:test";
import { loadProviders, removeProvider, saveProvider } from "../lib/llm-providers";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

const base = "/language-model-service/api";
const call = async (method: string, suffix: string, payload?: unknown) => {
	const path = `${base}${suffix}`;
	const url = new URL(`http://localhost${path}`);
	const response = await dispatch(new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		...(method === "GET" ? {} : { body: JSON.stringify(payload ?? {}) }),
	}), url, path);
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return { status: response.status, data: await response.json().catch(() => null) };
};

const enrollment = "ri.language-model-service..enrollment.test";
let modelRid = "";

beforeAll(async () => {
	await loadServices();
	await loadProviders();
	await saveProvider({
		id: "ops-077-echo",
		name: "Ops 077 echo",
		type: "echo",
		baseUrl: "echo://local",
		apiKey: null,
		keyHint: null,
		models: ["test-echo", "test-echo-second"],
		createdAt: new Date().toISOString(),
		updatedAt: new Date().toISOString(),
	});
	const listed = await call("PUT", "/model-management/models/v2", { pageSize: 1000 });
	expect(listed.status).toBe(200);
	const registered = (listed.data as { models: { rid: string; modelIdentifier: string }[] }).models.find((model) => model.modelIdentifier === "test-echo");
	if (!registered) throw new Error("registered echo model missing");
	modelRid = registered.rid;
});

test("model v2 reads filter, page, identify, and report metadata from registered providers", async () => {
	const page = await call("PUT", "/model-management/models/v2", { pageSize: 1 });
	expect(page.status).toBe(200);
	const first = page.data as { models: { rid: string }[]; nextPageToken: string };
	expect(first.models).toHaveLength(1);
	expect(first.nextPageToken).toBe("1");
	const next = await call("PUT", "/model-management/models/v2", { pageSize: 1, pageToken: first.nextPageToken });
	expect(next.status).toBe(200);
	const second = (next.data as { models: { rid: string }[] }).models;
	expect(second).toHaveLength(1);
	expect(second[0].rid).not.toBe(first.models[0].rid);
	const byRids = await call("PUT", "/model-management/models/v2/by-rids", { rids: [modelRid, "missing"] });
	expect(Object.keys((byRids.data as { models: object }).models)).toEqual([modelRid]);
	const metadata = await call("PUT", "/model-management/models/v2/metadata", { pageSize: 10 });
	expect((metadata.data as { models: { apiName: string }[] }).models[0].apiName).toBeString();
	const metadataByRid = await call("PUT", "/model-management/models/v2/metadata/by-rids", { rids: [modelRid] });
	expect((metadataByRid.data as { models: Record<string, unknown> }).models[modelRid]).toBeDefined();
	const missing = await call("PUT", "/model-management/models/v2/metadata/by-rids", { rids: ["missing"] });
	expect(missing.status).toBe(200);
	expect(missing.data).toEqual({ models: {} });
	const availability = await call("PUT", "/model-management/models/v2/availability/by-rids", { rids: [modelRid, "missing"] });
	expect((availability.data as { availability: Record<string, string> }).availability).toEqual({ [modelRid]: "AVAILABLE", missing: "NOT_AVAILABLE" });
	const identification = await call("GET", "/model-management/models/identification");
	expect((identification.data as { models: unknown[] }).models.length).toBeGreaterThan(90);
});

test("v2 model and metadata pagination rejects malformed bounds", async () => {
 for (const path of ["/model-management/models/v2", "/model-management/models/v2/metadata"]) {
  for (const payload of [{ pageSize: 0 }, { pageSize: -1 }, { pageSize: 1.5 }, { pageSize: "1" }, { pageToken: "-1" }, { pageToken: "NaN" }, { pageToken: "1.5" }, { pageToken: "9007199254740992" }]) {
   const response = await call("PUT", path, payload);
   expect(response.status).toBe(400);
   expect(response.data.errorCode).toBe("INVALID_ARGUMENT");
  }
  const exhausted = await call("PUT", path, { pageToken: "1000000" });
  expect(exhausted.status).toBe(200);
  expect(exhausted.data).toEqual({ models: [], nextPageToken: null });
 }
});

test("v2 model and metadata reads immediately reflect provider removal", async () => {
	const id = `catalog-refresh-${crypto.randomUUID()}`;
	const stamp = new Date().toISOString();
	await saveProvider({ id, name: "Removable provider", type: "echo", baseUrl: "echo://local", apiKey: null, keyHint: null, models: [id], createdAt: stamp, updatedAt: stamp });
	try {
		const page = await call("PUT", "/model-management/models/v2", { pageSize: 1000 });
		const registered = (page.data as { models: { rid: string; modelIdentifier: string }[] }).models.find((model) => model.modelIdentifier === id);
		if (!registered) throw new Error("registered model missing");
		const rid = registered.rid;
		for (const suffix of ["", "/metadata"]) {
			const found = await call("PUT", `/model-management/models/v2${suffix}/by-rids`, { rids: [rid] });
			expect(found.status).toBe(200);
			expect(Object.keys((found.data as { models: object }).models)).toEqual([rid]);
		}
		await removeProvider(id);
		for (const suffix of ["", "/metadata"]) {
			const missing = await call("PUT", `/model-management/models/v2${suffix}/by-rids`, { rids: [rid] });
			expect(missing.data).toEqual({ models: {} });
			const listed = await call("PUT", `/model-management/models/v2${suffix}`, { pageSize: 1000 });
			expect((listed.data as { models: { rid: string }[] }).models.some((model) => model.rid === rid)).toBe(false);
		}
	} finally {
		await removeProvider(id);
	}
});

test("enrollment configuration and attribution persist and read back", async () => {
	const configPath = `/model-management/enrollment/${enrollment}/config`;
	const updated = await call("PUT", configPath, { enrollmentConfig: { tier: "PREMIUM", allowedFeatures: ["TOOLS"] } });
	expect((updated.data as { enrollmentConfig: { tier: string } }).enrollmentConfig.tier).toBe("PREMIUM");
	const config = await call("GET", configPath);
	expect((config.data as { enrollmentConfig: { allowedFeatures: string[] } }).enrollmentConfig.allowedFeatures).toEqual(["TOOLS"]);
	const selfService = await call("PUT", `/model-management/enrollment/${enrollment}/self-service-config`, { enabled: false });
	expect((selfService.data as { enrollmentConfig: { enabled: boolean } }).enrollmentConfig.enabled).toBe(false);
	const tier = await call("GET", `/model-management/enrollment/${enrollment}/tier`);
	expect(tier.data).toBe("PREMIUM");
	const attributionPath = `/model-management/enrollment/${enrollment}/usage-attribution-config`;
	await call("PUT", attributionPath, { attributions: [{ type: "project", projectRid: "project-a" }] });
	const attribution = await call("GET", attributionPath);
	expect((attribution.data as { attributions: unknown[] }).attributions).toHaveLength(1);
	const enrollmentView = await call("GET", `/model-management/enrollment/${enrollment}`);
	expect((enrollmentView.data as { models: unknown[] }).models.length).toBeGreaterThan(90);
	await call("PUT", `/model-management/enrollment/${enrollment}/self-service-config`, { enabled: true });
	const modelAvailability = await call("GET", `/model-management/enrollment/${enrollment}/model-availability`);
	expect(Object.keys((modelAvailability.data as { availability: object }).availability)).toContain(modelRid);
});

test("family and feature enablement persist while rate limits derive from runtime configuration", async () => {
	const familyPath = `/model-management/model-family-enablement/${enrollment}/CUSTOM_TEST`;
	const allowed = await call("PUT", familyPath, { enabled: true });
	expect((allowed.data as { modelFamilies: string[] }).modelFamilies).toContain("CUSTOM_TEST");
	const families = await call("GET", `/model-management/model-family-enablement/${enrollment}`);
	expect((families.data as { modelFamilies: string[] }).modelFamilies).toContain("CUSTOM_TEST");
	const enabledForAttribution = await call("POST", "/model-management/model-families/enabled", { enrollmentRid: enrollment });
	expect((enabledForAttribution.data as { modelFamilies: string[] }).modelFamilies).toContain("CUSTOM_TEST");
	const feature = await call("PUT", `/model-management/feature-enablement/${enrollment}`, { feature: "AGENTS", enabled: true });
	expect((feature.data as { allowedFeatures: string[] }).allowedFeatures).toContain("AGENTS");
	const config = await call("GET", `/model-management/enrollment/${enrollment}/config`);
	expect((config.data as { enrollmentConfig: { allowedFeatures: string[] } }).enrollmentConfig.allowedFeatures).toContain("AGENTS");
	for (const [path, method] of [
		[`/model-management/enrollment/${enrollment}/rate-limits`, "GET"],
		[`/model-management/enrollment/${enrollment}/rate-limits/v2`, "POST"],
		["/model-management/rate-limits", "POST"],
		["/model-management/rate-limits/v2", "POST"],
		["/model-management/rate-limits/default-per-user", "POST"],
	] as const) {
		const response = await call(method, path, { rids: [modelRid] });
		expect((response.data as { rateLimits: { requestsPerMinute: number }[] }).rateLimits[0].requestsPerMinute).toBeGreaterThan(0);
	}
	await call("PUT", `/model-management/enrollment/${enrollment}/config`, { enabled: false });
	const disabledLimits = await call("POST", `/model-management/enrollment/${enrollment}/rate-limits/v2`, { rids: [modelRid] });
	expect(disabledLimits.status).toBe(200);
	expect((disabledLimits.data as { rateLimits: { requestsPerMinute: number }[] }).rateLimits[0].requestsPerMinute).toBe(0);
	const disabledForAttribution = await call("POST", "/model-management/rate-limits/v2", { enrollmentRid: enrollment, rids: [modelRid, "missing"] });
	expect(disabledForAttribution.status).toBe(200);
	expect((disabledForAttribution.data as { rateLimits: unknown[] }).rateLimits).toEqual([
		expect.objectContaining({ languageModelRid: modelRid, requestsPerMinute: 0 }),
	]);
	const projectRid = `ri.compass.main.project.${crypto.randomUUID()}`;
	const stamp = new Date().toISOString();
	resources.push({ rid: projectRid, name: "Attributed model usage", type: "compass-project", parent: null, organization: enrollment, createdBy: "test", createdAt: stamp, updatedAt: stamp });
	const projectRequest = { attribution: { type: "project", project: { projectRid } }, rids: [modelRid] };
	const disabledProjectLimits = await call("POST", "/model-management/rate-limits/v2", projectRequest);
	expect(disabledProjectLimits.status).toBe(200);
	expect((disabledProjectLimits.data as { rateLimits: { requestsPerMinute: number }[] }).rateLimits[0].requestsPerMinute).toBe(0);
	await call("PUT", `/model-management/enrollment/${enrollment}/config`, { enabled: true });
	const enabledProjectLimits = await call("POST", "/model-management/rate-limits/v2", projectRequest);
	expect((enabledProjectLimits.data as { rateLimits: { requestsPerMinute: number }[] }).rateLimits[0].requestsPerMinute).toBeGreaterThan(0);
	const enabledLimits = await call("POST", `/model-management/enrollment/${enrollment}/rate-limits/v2`, { rids: [modelRid] });
	expect((enabledLimits.data as { rateLimits: { requestsPerMinute: number }[] }).rateLimits[0].requestsPerMinute).toBeGreaterThan(0);
	const modelLimit = await call("POST", `/model-management/rate-limit/${modelRid}`, { attribution: { type: "user", user: {} } });
	expect((modelLimit.data as { tpm: number }).tpm).toBeGreaterThan(0);
	const versions = await call("POST", "/model-management/function/versions", { rids: [modelRid] });
	expect((versions.data as { versions: unknown[] }).versions).toHaveLength(1);
});

test("legacy model views and usage attribution are derived from model and user state", async () => {
	for (const [method, path] of [
		["GET", "/model-management/models"],
		["POST", "/model-management/models"],
		["GET", "/model-management/models/view"],
		["GET", "/model-management/native-models"],
	] as const) {
		const response = await call(method, path, { type: "user", user: {} });
		expect((response.data as { models: unknown[] }).models.length).toBeGreaterThan(90);
	}
	const defaults = await call("GET", "/model-management/default-usage-attribution");
	expect(defaults.data).toEqual({ type: "user", user: {} });
	const user = await call("GET", "/model-management/user-usage-attribution");
	expect(user.data).toEqual(defaults.data);
});
