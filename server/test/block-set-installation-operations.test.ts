import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { byRid } from "../lib/store";
import { dispatch, loadServices } from "../router";
import { installBlockSet, installationByRid, registerBlockSetVersion } from "../services/marketplace-install";

beforeAll(loadServices);

const call = async (path: string, method = "GET", payload?: unknown) => {
	const url = new URL(`http://localhost/marketplace/api${path}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: payload === undefined ? undefined : JSON.stringify(payload),
	});
	const response = await dispatch(req, url, url.pathname);
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	if (!response.ok) throw new Error(`${response.status} ${await response.text()}`);
	return response.json();
};

test("installation operations work against installed block resources and persisted jobs", async () => {
	const productId = `operations-${crypto.randomUUID()}`;
	registerBlockSetVersion(productId, { versionId: "v1", inputs: {}, blocks: [{ id: "output", spec: { kind: "folder", name: "Install output" } }] });
	const installed = await installBlockSet(productId, "v1", "ri.compass.main.folder.proj-demo");
	expect(installed.ok).toBe(true);
	const rid = installed.installationRid as string;
	const output = installed.created[0].rid;
	const oldJob = installed.jobRid as string;
	expect((await call(`/block-set-installation/${rid}/resolved-shapes`)).resolvedOutputs.output.compassResource.rid).toBe(output);
	expect((await call(`/block-set-installation/resolved-entities/${rid}`)).resolvedEntities.output).toBe(output);
	expect((await call("/block-set-installation/get-installation-provenance", "POST", { type: "rid", rid: { rid: output } })).blockSetInstallationRid).toBe(rid);
	expect((await call("/block-set-installation/metadata")).values.some((item: { blockSetInstallationRid: string }) => item.blockSetInstallationRid === rid)).toBe(true);
	expect((await call("/block-set-installation/metadata?blockSetId=not-mine")).values).toEqual([]);
	expect((await call(`/block-set-installation/${rid}/uninstall/preview/v2`, "POST", {})).resourcesToDelete).toContain(output);
	expect((await call(`/block-set-installation/${rid}/uninstall/preview`, "POST", {})).resourcesToDelete).toContain(output);
	expect((await call(`/block-set-installation/${rid}/cleanup-unused-shapes/preview`, "POST", { outputShapesToDetach: ["output"] })).resourcesToDetach).toEqual([output]);
	expect((await call(`/block-set-installation/jobs/${oldJob}/details`)).blockSetInstallations).toContain(rid);
	expect((await call(`/block-set-installation/cancel-jobs/${oldJob}`, "POST", {})).status.type).toBe("error");
	expect((await call(`/block-set-installation/jobs/${oldJob}/details`)).status.type).toBe("error");
	const canceledJobs = await call(`/block-set-installation/jobs?blockSetInstallationRid=${rid}`);
	expect(canceledJobs.values).toHaveLength(1);
	expect(canceledJobs.values[0].status.type).toBe("error");
	expect(canceledJobs.values[0].jobRid).toBe(oldJob);
	expect((await call("/block-set-installation/jobs?marketplaceRid=missing")).values).toEqual([]);
	const retried = await call(`/block-set-installation/jobs/${oldJob}/retry`, "POST", {});
	expect(retried.jobRid).not.toBe(oldJob);
	expect((await call(`/block-set-installation/jobs/${retried.jobRid}/details`)).status.type).toBe("success");
	const next = await call(`/block-set-installation/jobs/${retried.jobRid}/retry/v2`, "POST", {});
	expect(next.jobRid).not.toBe(retried.jobRid);
	await call("/block-set-installation/move", "POST", { blockSetInstallationRids: [rid], marketplaceRid: "ri.marketplace.main.marketplace.new" });
	expect(installationByRid(rid)?.storeRid).toBe("ri.marketplace.main.marketplace.new");
	const movedMetadata = await call("/block-set-installation/metadata?marketplaceRid=ri.marketplace.main.marketplace.new");
	expect(movedMetadata.values.some((item: { blockSetInstallationRid: string }) => item.blockSetInstallationRid === rid)).toBe(true);
	expect((await call("/block-set-installation/validate-install-block-sets-request", "POST", { createNewInstallations: { invalid: { targetState: { targetVersion: { marketplaceRid: "wrong", blockSetVersionId: "wrong" } } } } })).blockSetValidationErrors[0].blockSetReference).toEqual({ type: "newBlockSet", newBlockSet: "invalid" });
	const detached = await call(`/block-set-installation/${rid}/detach`, "POST", { outputShapesToDetach: ["output"] });
	expect(detached.detached[0].rid).toBe(output);
	expect((await call(`/block-set-installation/${rid}/resolved-shapes`)).detached).toContain(output);
	expect(byRid(output)?.name).toBe("Install output");
	const persisted = await kvGet<{ rid: string; storeRid: string }[]>("fossantir", "marketplace-installs");
	expect(persisted?.find((item) => item.rid === rid)?.storeRid).toBe("ri.marketplace.main.marketplace.new");
});

test("job and installation metadata pagination honor the client query parameters", async () => {
	const productId = `pages-${crypto.randomUUID()}`;
	const storeRid = `store-${crypto.randomUUID()}`;
	registerBlockSetVersion(productId, { versionId: "v1", inputs: {}, blocks: [{ id: "folder", spec: { kind: "folder", name: "Paged output" } }] });
	const first = await installBlockSet(productId, "v1", "ri.compass.main.folder.proj-demo", {}, { storeRid });
	const second = await installBlockSet(productId, "v1", "ri.compass.main.folder.proj-demo", {}, { storeRid });
	expect(first.ok && second.ok).toBe(true);
	const jobs = await call(`/block-set-installation/jobs?marketplaceRid=${storeRid}&limit=1`);
	expect(jobs.values.map((job: { jobRid: string }) => job.jobRid)).toEqual([first.jobRid]);
	expect(jobs.nextPageToken).toBe("1");
	const nextJobs = await call(`/block-set-installation/jobs?marketplaceRid=${storeRid}&limit=1&pageToken=${jobs.nextPageToken}`);
	expect(nextJobs.values.map((job: { jobRid: string }) => job.jobRid)).toEqual([second.jobRid]);
	expect(nextJobs.nextPageToken).toBeNull();
	const metadata = await call(`/block-set-installation/metadata?marketplaceRid=${storeRid}&blockSetId=${productId}&lastConsistentBlockSetVersionId=v1&limit=1`);
	expect(metadata.values.map((item: { blockSetInstallationRid: string }) => item.blockSetInstallationRid)).toEqual([first.installationRid]);
	expect(metadata.nextPageToken).toBe("1");
	const nextMetadata = await call(`/block-set-installation/metadata?marketplaceRid=${storeRid}&limit=1&pageToken=1`);
	expect(nextMetadata.values[0].blockSetInstallationRid).toBe(second.installationRid);
	expect(nextMetadata.nextPageToken).toBeNull();
	expect((await call(`/block-set-installation/metadata?marketplaceRid=${storeRid}&lastConsistentBlockSetVersionId=missing`)).values).toEqual([]);
	expect((await call(`/block-set-installation/${first.installationRid}/uninstall/preview`, "POST")).resourcesToDelete).toEqual([first.created[0].rid]);
});

test("previews leave installed resources intact and resolution is installation scoped", async () => {
	const productId = `preview-${crypto.randomUUID()}`;
	registerBlockSetVersion(productId, { versionId: "v1", inputs: {}, blocks: [{ id: "folder", spec: { kind: "folder", name: "Preview output" } }] });
	const first = await installBlockSet(productId, "v1", "ri.compass.main.folder.proj-demo");
	const second = await installBlockSet(productId, "v1", "ri.compass.main.folder.proj-demo");
	expect(first.ok && second.ok).toBe(true);
	const rid = first.installationRid as string;
	const output = first.created[0].rid;
	const preview = await call(`/block-set-installation/${rid}/uninstall/preview/v2`, "POST", {});
	expect(preview.resourcesToDelete).toEqual([output]);
	expect(preview.resourcesToDelete).not.toContain(second.created[0].rid);
	expect((await call(`/block-set-installation/${rid}/cleanup-unused-shapes/preview`, "POST", { outputShapesToDetach: ["missing"] })).resourcesToDetach).toEqual([]);
	expect((await call(`/block-set-installation/${rid}/cleanup-unused-shapes/preview`, "POST", { outputShapesToDetach: ["folder"] })).resourcesToDetach).toEqual([output]);
	expect((await call(`/block-set-installation/resolved-entities/${rid}`)).resolvedEntities.folder).toBe(output);
	expect(byRid(output)?.name).toBe("Preview output");
	const persisted = await kvGet<{ rid: string; engine: { blocks: Record<string, { rid: string }>; detached: string[] } }[]>("fossantir", "marketplace-installs");
	const state = persisted?.find((item) => item.rid === rid)?.engine;
	expect(state?.blocks.folder.rid).toBe(output);
	expect(state?.detached).toEqual([]);
	expect((await call("/block-set-installation/get-installation-provenance", "POST", { type: "rid", rid: { rid: second.created[0].rid } })).blockSetInstallationRid).toBe(second.installationRid);
	expect((await call("/block-set-installation/get-installation-provenance", "POST", { type: "rid", rid: { rid: "missing" } }))).toEqual({});
	expect((await call("/block-set-installation/validate-install-block-sets-request", "POST", { modifyExistingInstallations: { [rid]: { targetState: { targetVersion: { marketplaceRid: "missing", blockSetVersionId: "missing" } } } } })).blockSetValidationErrors[0].error.type).toBe("blockSetVersionDoesNotExist");
	const invalid = await call("/block-set-installation/validate-install-block-sets-request", "POST", { modifyExistingInstallations: { missing: {} } });
	expect(invalid.blockSetValidationErrors[0].error.type).toBe("blockSetInstallationDoesNotExist");
});

test("placeholders are created and updated inside the requested Compass folder", async () => {
	const parent = "ri.compass.main.folder.proj-demo";
	const created = await call("/block-set-installation/placeholders", "POST", { location: { compassFolder: parent }, inputShapesToCreatePlaceholdersFor: { note: { name: "Draft note" } } });
	const rid = created.resolvedInputShapes.note.compassResource.rid;
	expect(byRid(rid)?.parent).toBe(parent);
	const updated = await call("/block-set-installation/placeholders/update", "POST", { location: { compassFolder: parent }, inputShapesToCreatePlaceholdersFor: { note: { name: "Renamed note" } }, resolvedInputShapes: created.resolvedInputShapes });
	expect(updated.resolvedInputShapes.note.compassResource.rid).toBe(rid);
	expect(byRid(rid)?.name).toBe("Renamed note");
	expect((await kvGet<Record<string, unknown>>("marketplace-placeholders", parent))?.note).toEqual(updated.resolvedInputShapes.note);
});

const status = async (path: string, method: string, payload?: unknown) => {
	const url = new URL(`http://localhost/marketplace/api${path}`);
	const response = await dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, body: payload === undefined ? undefined : JSON.stringify(payload) }), url, url.pathname);
	return { status: response?.status, body: await response?.json() };
};

test("operations reject unknown installations and jobs and malformed requests", async () => {
	const missingJob = await status("/block-set-installation/cancel-jobs/ri.marketplace.main.job.none", "POST", {});
	expect(missingJob.status).toBe(404);
	expect(missingJob.body.errorName).toBe("BlockSetInstallation:JobNotFound");
	expect((await status("/block-set-installation/jobs/ri.marketplace.main.job.none/retry/v2", "POST", {})).status).toBe(404);
	for (const action of ["detach", "cleanup-unused-shapes/preview", "uninstall/preview/v2"]) {
		const missing = await status(`/block-set-installation/ri.marketplace.main.installation.none/${action}`, "POST", { outputShapesToDetach: ["x"] });
		expect(missing.status).toBe(404);
		expect(missing.body.errorName).toBe("BlockSetInstallation:InstallationNotFound");
	}
	expect((await status("/block-set-installation/move", "POST", { blockSetInstallationRids: [] })).status).toBe(400);
	expect((await status("/block-set-installation/placeholders", "POST", { location: { compassFolder: "ri.compass.main.folder.none" }, inputShapesToCreatePlaceholdersFor: { a: { name: "A" } } })).status).toBe(400);
	const moved = await call("/block-set-installation/move", "POST", { blockSetInstallationRids: ["ri.marketplace.main.installation.none"], marketplaceRid: "ri.marketplace.main.marketplace.x" });
	expect(moved.moved).toEqual([]);
});
