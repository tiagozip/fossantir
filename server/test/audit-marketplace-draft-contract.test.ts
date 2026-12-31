import { expect, test } from "bun:test";
import installationService, { installationByRid, installBlockSet, registerBlockSetVersion } from "../services/marketplace-install";
import { marketplaceCall } from "./marketplace-api-call";

const call = marketplaceCall(installationService);
const folder = "ri.compass.main.folder.proj-demo";

test("a job draft answers the shapes the draft editor reads and keeps its rid as the job", async () => {
	const productId = `contract-${crypto.randomUUID()}`;
	registerBlockSetVersion(productId, { versionId: "v1", inputs: { source: { kind: "folder", sourceRid: "original" }, second: { kind: "folder", sourceRid: "original" } }, blocks: [{ id: "output", spec: { kind: "folder", name: "Contract output" } }] });
	const { installationRid } = await installBlockSet(productId, "v1", folder, { source: folder, second: folder });
	if (!installationRid) throw new Error("installation failed");
	const { draft } = await call("/installation-job-draft", "POST", { installations: [{ installationRid }] });
	const path = `/installation-job-draft/${draft.rid}`;
	const chosen = { type: "compassResource", compassResource: { rid: folder } };
	await call(path, "PUT", { installations: [{ installationRid, targetInputShapes: { source: chosen }, overrides: { targetLocation: { ontology: { ontologyRid: "ri.ontology.main.ontology.chosen" } } } }] });

	expect((await call(`${path}/status`)).status).toEqual({ type: "idle", idle: {} });
	expect((await call(`${path}/input-statistics`)).statistics).toEqual({
		mandatory: { totalCount: 2, manualCount: 1, automappedCount: 0, defaultCount: 0 },
		optional: { totalCount: 0, manualCount: 0, automappedCount: 0, defaultCount: 0 },
		linked: { fulfilledCount: 0 },
	});

	const unresolved = await call(`${path}/unresolved`);
	expect(unresolved.metadata.createdByUser).toBe(draft.createdBy);
	expect(unresolved.draft.installations[0].targetVersion).toEqual({ marketplaceRid: installationByRid(installationRid)?.storeRid as string, blockSetVersionId: "v1" });
	expect(unresolved.draft.installations[0].targetLocation.compass.projectRid).toBe(folder);
	expect(unresolved.draft.installations[0].targetLocation.ontology.ontologyRid).toBe("ri.ontology.main.ontology.chosen");

	const resolved = (await call(`${path}/resolved`)).draft;
	expect(resolved.installations[0].appliedRecommendations).toEqual([]);
	expect(resolved.installations[0].resolvedInputShapesAndProvenance).toEqual({ source: [{ source: { type: "manuallyProvided", manuallyProvided: { resolvedInput: chosen } } }] });
	expect(resolved.ownerValidationErrors).toEqual({
		type: "validations",
		validations: {
			jobValidationErrors: [],
			blockSetValidationErrors: [],
			shapeValidationErrors: [{ blockSetReference: { type: "existingBlockSet", existingBlockSet: installationRid }, blockSetShapeId: "second", error: { type: "inputShapeNotSpecified", inputShapeNotSpecified: {} } }],
		},
	});

	expect((await call(`${path}/submit`, "POST", {})).jobRid).toBe(draft.rid);
	expect(installationByRid(installationRid)?.jobRid).toBe(draft.rid);
	expect((await call(`/block-set-installation/jobs/${draft.rid}`)).jobRid).toBe(draft.rid);
});
