import { beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { userContext } from "../lib/current-user";
import { byRid } from "../lib/store";
import { dispatch, loadServices } from "../router";
import { registerExtraSeed } from "../lib/seed-extra";
import { setDependencies } from "../lib/dependency-graph";

beforeAll(async () => { await loadServices(); registerExtraSeed(); });

const call = async (path: string, value: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const response = await dispatch(new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(value) }), url, url.pathname);
	if (!response) throw new Error(`unhandled ${path}`);
	return { status: response.status, body: await response.json() };
};

const upstream = "ri.foundry.main.dataset.customers";
const downstream = "ri.foundry.main.dataset.orders";

test("make2 previews dependencies, hierarchy, schedule targets, and executes builds", async () => {
	await setDependencies(downstream, [{ rid: upstream }]);
	const preview = await call("/monocle/api/make2/preview", { selectedDatasets: [downstream], type: "UPSTREAM", branch: "master" });
	expect(preview.status).toBe(200);
	const ordered = preview.body.makePreviewJobSpecs.map((spec: { outputDatasets: { rid: string }[] }) => spec.outputDatasets[0].rid);
	expect(ordered).toContain(upstream);
	expect(ordered.indexOf(upstream)).toBeLessThan(ordered.indexOf(downstream));
	expect(preview.body.staleJobSpecs.length + preview.body.nonStaleJobSpecs.length).toBe(ordered.length);
	const selected = await call("/monocle/api/make2/preview", { selectedDatasets: [downstream], type: "SELECTED", branch: "master" });
	expect(selected.status).toBe(200);
	expect(selected.body.makePreviewJobSpecs.map((spec: { outputDatasets: { rid: string }[] }) => spec.outputDatasets[0].rid)).toEqual([downstream]);

	const hierarchy = await call("/monocle/api/make2/schedule-hierarchy", { selectedDatasets: [downstream], type: "UPSTREAM", branch: "master" });
	expect(hierarchy.status).toBe(200);
	expect(hierarchy.body.order).toEqual(ordered);
	expect(hierarchy.body.dependencies[downstream]).toContain(upstream);

	const schedulePreview = await call("/monocle/api/make2/preview-schedule2", { scheduleRid: "ri.scheduler.main.schedule.demo-orders", branch: "master" });
	expect(schedulePreview.status).toBe(200);
	expect(schedulePreview.body.makePreviewJobSpecs.some((spec: { outputDatasets: { rid: string }[] }) => spec.outputDatasets[0].rid === downstream)).toBe(true);

	const executed = await call("/monocle/api/make2", { selectedDatasets: [downstream], type: "UPSTREAM", branch: "master" });
	expect(executed.status).toBe(200);
	expect(executed.body.buildRid).toContain("ri.foundry.main.build.");
	expect(executed.body.builds.map((run: { datasetRid: string }) => run.datasetRid)).toEqual(ordered);
	expect(executed.body.builds.every((run: { status: string }) => run.status === "SUCCEEDED")).toBe(true);

	const after = await call("/monocle/api/make2/preview", { selectedDatasets: [downstream], type: "UPSTREAM", branch: "master" });
	expect(after.status).toBe(200);
	expect(after.body.nonStaleJobSpecs.length).toBeGreaterThan(0);

	const missing = await call("/monocle/api/make2/preview", { selectedDatasets: ["ri.foundry.main.dataset.missing"] });
	expect(missing.status).toBe(404);
});

test("make2 refuses a schedule whose datasets the caller cannot read", async () => {
	const username = `make-${crypto.randomUUID().slice(0, 8)}`;
	const { id } = await createUser({ username });
	setOrganizationMembers(createOrganization(username).rid, [id]);
	const resource = byRid(downstream);
	if (!resource) throw new Error("Missing seeded dataset");
	const before = resource.organization;
	resource.organization = createOrganization(`${username}-owner`).rid;
	for (const route of ["preview", "preview-schedule2", "schedule-hierarchy"]) {
		const response = await userContext.run({ id, username, displayName: username, email: "", isAdmin: false }, () =>
			call(`/monocle/api/make2/${route}`, { scheduleRid: "ri.scheduler.main.schedule.demo-orders", branch: "master" }));
		expect(response.status).toBe(404);
		expect(JSON.stringify(response.body)).not.toContain("jobSpec");
	}
	resource.organization = before;
});
