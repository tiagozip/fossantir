import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { createObjective } from "../lib/objectives";
import { enrollmentRid } from "../lib/workspace-settings-store";
import { dispatch, loadServices } from "../router";

await loadServices();

const call = async (path: string, method = "GET", payload?: unknown) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const response = await dispatch(new Request(url, { method, body: payload === undefined ? undefined : JSON.stringify(payload) }), url, url.pathname);
	if (!response) throw new Error(`unhandled ${path}`);
	expect(response.status).toBe(method === "PUT" ? 204 : 200);
	return response.status === 204 ? undefined : response.json();
};

test("ModelEnrollmentManagementService persists isolated configuration and resolves objective enrollment profiles", async () => {
	const configPath = `/enrollments/enrollment/${enrollmentRid}/configuration`;
	await call(configPath, "PUT", { maxReplicas: 4, enabled: true });
	expect(await call(configPath)).toEqual({ maxReplicas: 4, enabled: true });
	await call(configPath, "PUT", { maxReplicas: 2 });
	expect(await call(configPath)).toEqual({ maxReplicas: 2 });
	const profiles = { replicaProfiles: { small: { cpu: 2, memoryGb: 4 } } };
	await call(`/enrollments/enrollment/${enrollmentRid}/replicaProfiles`, "PUT", profiles);
	expect(await call(`/enrollments/enrollment/${enrollmentRid}/replicaProfiles`)).toEqual(profiles);
	await call("/enrollments/enrollment/other/replicaProfiles", "PUT", { replicaProfiles: {} });
	expect(await call("/enrollments/enrollment/other/replicaProfiles")).toEqual({ replicaProfiles: {} });
	const objective = createObjective({ name: "Profile objective", parentRid: "ri.compass.main.folder.0" });
	expect(await call(`/enrollments/objective/${objective.rid}/replicaProfiles`)).toEqual(profiles);
	expect(await kvGet("model-enrollment-management", `${enrollmentRid}:replicaProfiles`)).toEqual(profiles);
});
