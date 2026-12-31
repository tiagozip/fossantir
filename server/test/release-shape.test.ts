import { beforeAll, expect, test } from "bun:test";
import { createObjective, createSubmission } from "../lib/objectives";
import { loadServices } from "../router";
import { commitVersion, registerVersion } from "../services/models";
import { admin, sendAs } from "./_as-user";

beforeAll(loadServices);

test("releases carry the name union, creation fields and reject a duplicate union name", async () => {
	const objective = createObjective({ name: "release shape", parentRid: "ri.compass.main.folder.proj-demo" });
	const artifact = { kind: "linear" as const, task: "regression" as const, target: "y", features: ["x"], time: null, means: [0], scales: [1], intercept: 1, weights: [2], horizon: 0, rows: 2, metrics: { rmse: 0 } };
	const version = await commitVersion(registerVersion({ modelRid: "ri.models.main.model.release-shape", runRid: "run", trainerType: "linearRegression", runner: "builtin", metrics: { rmse: 0 }, trainedRows: 2, artifact }));
	const submission = createSubmission(objective.rid, { name: "candidate", modelRid: version.modelRid, modelVersionRid: version.rid });
	const root = `/foundry-ml/api/deployment/catalog/v1/objective/${objective.rid}/releases`;
	const releaseName = { type: "unrestrictedName", unrestrictedName: "1.0" };
	const created = await sendAs(admin, "POST", `${root}/v2`, { submissionRid: submission.rid, releaseName, releaseDescription: "" });
	expect(created.status).toBe(200);
	const [listed] = (await sendAs(admin, "GET", `${root}/v2`)).data.values;
	expect(listed).toMatchObject({ name: releaseName, creationUserId: admin.id, submissionRid: submission.rid, tags: [] });
	expect(Date.parse(listed.creationDate)).toBeGreaterThan(0);
	const duplicate = await sendAs(admin, "POST", `${root}/v2`, { submissionRid: submission.rid, releaseName, releaseDescription: "" });
	expect(duplicate.status).toBe(409);
	expect(duplicate.data.errorName).toBe("FoundryMl:DuplicateObjectiveVersionName");
	expect((await sendAs(admin, "POST", `${root}/v2`, { submissionRid: submission.rid, releaseName: "1.0" })).status).toBe(409);
	expect((await sendAs(admin, "POST", `${root}/tag/${listed.releaseRid}`, { tagId: "STAGING" })).data).toMatchObject({ name: releaseName, tags: ["STAGING"] });
	expect((await sendAs(admin, "GET", `${root}/tag/STAGING/latest/v2`)).data.name).toEqual(releaseName);
});
