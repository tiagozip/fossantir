import { beforeAll, describe, expect, test } from "bun:test";
import { pg } from "../db";
import { state } from "../lib/compass-state";
import type { Ctx } from "../router";
import sparkConfigurationService, { saveSparkProfile } from "../services/spark-configuration-service";

const base = "/spark-configuration-service/api";
const call = async (method: string, path: string, payload: unknown = {}) => {
	const url = new URL(path.startsWith(`${base}/`) ? path : `${base}${path}`, "http://localhost");
	const response = await sparkConfigurationService.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => payload,
	} satisfies Ctx);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};
const json = async (method: string, path: string, payload: unknown = {}) => {
	const response = await call(method, path, payload);
	expect(response.status).toBe(200);
	return response.json();
};

beforeAll(async () => {
	await pg`delete from kv where namespace like 'spark-configuration-service:%'`;
	state.imports["ri.compass.main.folder.proj-demo"] = [];
	await saveSparkProfile({ name: "standard", rid: "ri.spark.profile.standard", family: "Eddie Spark Profiles", repositoryRids: ["repo-a"], internal: true });
	await saveSparkProfile({ name: "large", rid: "ri.spark.profile.large", family: "Eddie Spark Profiles", repositoryRids: ["repo-b"] });
	await saveSparkProfile({ name: "small-container", rid: "ri.spark.container.small", family: "Containers", repositoryRids: ["repo-a"], resources: { cpu: 2, memoryMb: 4096 } }, true);
	await saveSparkProfile({ name: "large-container", rid: "ri.spark.container.large", family: "Containers", repositoryRids: ["repo-b"], resources: { cpu: 8, memoryMb: 16384 } }, true);
});

describe("spark profile catalog", () => {
	test("lists profiles, internal profiles, families, names and repository choices", async () => {
		const profiles = await json("GET", "/spark-configuration-service/api/profiles");
		expect(profiles.map((p: { name: string; rid: string }) => [p.name, p.rid])).toEqual([
			["large", "ri.spark.profile.large"],
			["standard", "ri.spark.profile.standard"],
		]);
		expect((await json("GET", "/profiles/internal")).map((p: { name: string }) => p.name)).toEqual(["standard"]);
		expect((await json("GET", "/profiles/repo/repo-a")).map((p: { name: string }) => p.name)).toEqual(["standard"]);
		expect((await json("GET", "/profiles/repo/repo-a/containers")).map((p: { name: string }) => p.name)).toEqual(["small-container"]);
		expect((await json("GET", "/profiles/standard")).rid).toBe("ri.spark.profile.standard");
		const families = await json("GET", "/profiles/families?maybeUsageAttributionRid=ri.compass.main.folder.proj-demo");
		expect(families[0].profiles.map((p: { name: string }) => p.name)).toEqual(["large", "standard"]);
	});

	test("container endpoints batch, filter and compute resource thresholds", async () => {
		expect((await json("POST", "/profiles/containers", { projectRid: "ri.compass.main.folder.proj-demo" })).map((p: { name: string }) => p.name)).toEqual(["large-container", "small-container"]);
		expect((await json("POST", "/profiles/containerProfiles", { containerProfileNames: ["small-container"] })).map((p: { name: string }) => p.name)).toEqual(["small-container"]);
		expect((await json("POST", "/profiles/containers/valid-for-resources", { resources: { cpu: 4, memoryMb: 8000 } })).map((p: { name: string }) => p.name)).toEqual(["large-container"]);
		expect(await json("POST", "/profiles/containerResourceThresholds", { projectRid: "ri.compass.main.folder.proj-demo" })).toEqual({ cpu: 8, memoryMb: 16384 });
		expect(await json("POST", "/profiles/containers/valid-for-resources", { resources: { cpu: 16 } })).toEqual([]);
		expect(await json("POST", "/profiles/containerProfiles", { profileNames: ["missing"] })).toEqual([]);
		await saveSparkProfile({ name: "large-container", rid: "ri.spark.container.large", family: "Containers", projectRids: ["other-project"], resources: { cpu: 8, memoryMb: 16384 } }, true);
		expect(await json("POST", "/profiles/containerResourceThresholds", { projectRid: "ri.compass.main.folder.proj-demo" })).toEqual({ cpu: 2, memoryMb: 4096 });
		expect((await json("POST", "/profiles/containers", { projectRid: "ri.compass.main.folder.proj-demo" })).map((p: { name: string }) => p.name)).toEqual(["small-container"]);
	});

	test("imports persist and change every permission operation response", async () => {
		const request = { enrollmentResolutionRequest: { projectRid: "ri.compass.main.folder.proj-demo" }, profileNames: ["standard"] };
		for (const path of ["/profiles/operations", "/profiles/operationsEnrollmentScoped", "/profiles/v2/operationsEnrollmentScoped"]) {
			expect((await json("POST", path, request)).profileOperations.standard).toContain("IMPORT");
		}
		expect(await json("POST", "/profiles/import", { projectRid: "ri.compass.main.folder.proj-demo", profileName: "standard" })).toEqual({});
		for (const path of ["/profiles/operations", "/profiles/operationsEnrollmentScoped", "/profiles/v2/operationsEnrollmentScoped"]) {
			expect((await json("POST", path, request)).profileOperations.standard).toEqual(["VIEW", "USE"]);
		}
		await json("POST", "/profiles/import", { projectRid: "ri.compass.main.folder.proj-demo", profileName: "standard" });
		expect(state.imports["ri.compass.main.folder.proj-demo"].filter((rid) => rid === "ri.spark.profile.standard")).toHaveLength(1);
		const containerRequest = { enrollmentResolutionRequest: { projectRid: "ri.compass.main.folder.proj-demo" }, containerProfileNames: ["small-container"] };
		expect((await json("POST", "/profiles/v2/containerOperationsEnrollmentScoped", containerRequest)).profileOperations["small-container"]).toContain("IMPORT");
		expect(await json("POST", "/profiles/importContainer", { projectRid: "ri.compass.main.folder.proj-demo", containerProfileName: "small-container" })).toEqual({});
		expect((await json("POST", "/profiles/v2/containerOperationsEnrollmentScoped", containerRequest)).profileOperations["small-container"]).toEqual(["VIEW", "USE"]);
		expect(state.imports["ri.compass.main.folder.proj-demo"]).toContain("ri.spark.profile.standard");
		const [persisted] = await pg`select value from kv where namespace = 'compass' and key = 'state'`;
		expect(persisted.value.imports["ri.compass.main.folder.proj-demo"]).toContain("ri.spark.profile.standard");
		const after = await json("GET", "/profiles/families?maybeUsageAttributionRid=ri.compass.main.folder.proj-demo");
		expect(after[0].profiles.find((p: { name: string }) => p.name === "standard").isImported).toBe(true);
		expect((await json("GET", "/profiles/repo/ri.stemma.main.repository.repo-airline")).map((p: { name: string }) => p.name)).toContain("standard");
		expect((await json("GET", "/profiles/repo/ri.stemma.main.repository.repo-airline/containers")).map((p: { name: string }) => p.name)).toContain("small-container");
		expect(await json("GET", "/profiles/repo/missing-repo")).toEqual([]);
	});

	test("unknown profile and route return distinct conjure errors", async () => {
		expect((await call("GET", "/profiles/missing")).status).toBe(404);
		expect((await (await call("GET", "/profiles/missing")).json()).errorName).toBe("SparkConfigurationService:ProfileNotFound");
		expect((await call("GET", "/unknown")).status).toBe(404);
		expect((await call("POST", "/profiles/import", { projectRid: "missing", profileName: "standard" })).status).toBe(404);
		expect((await call("POST", "/profiles/import", {})).status).toBe(400);
		expect((await json("POST", "/profiles/operations", { profileNames: ["missing"] })).profileOperations.missing).toEqual([]);
	});
});
