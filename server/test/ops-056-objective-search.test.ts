import { expect, test } from "bun:test";
import { createObjective, createSubmission, saveObjectiveEngine } from "../lib/objectives";
import service from "../services/foundryml";

const path = "/foundry-ml/api/objectives/search/linked-models";
const call = async (modelRids: string[]) => {
 const url = new URL(path, "http://localhost");
 const response = await service.handle({ req: new Request(url, { method: "PUT" }), url, path, method: "PUT", body: async () => ({ modelRids }) });
 expect(response?.status).toBe(200);
 return (await response!.json()).submissions as { rid: string }[];
};
test("linked model search uses stored, non-archived submissions", async () => {
 const objective = createObjective({ name: "ops 056", parentRid: "ri.compass.main.folder.root" });
 const modelRid = `ri.models.main.model.${crypto.randomUUID()}`;
 const submission = createSubmission(objective.rid, { modelRid, modelVersionRid: "v1" });
 await saveObjectiveEngine();
 expect((await call([modelRid])).map((item) => item.rid)).toContain(submission.rid);
 expect(await call(["missing-model"])).toEqual([]);
 submission.archived = true;
 await saveObjectiveEngine();
 expect(await call([modelRid])).toEqual([]);
});
