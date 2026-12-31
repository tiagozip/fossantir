import { expect, test } from "bun:test";
import fde from "../services/ai-fde";

const post = async (path: string, payload: unknown) => {
 const url = new URL(path, "http://localhost");
 const response = await fde.handle({url, path: url.pathname, method: "POST", req: new Request(url, {method: "POST"}), body: async () => payload});
 expect(response?.status).toBe(200);
 return response?.json();
};

test("logic diffs compare stored versions and unsaved snapshots", async () => {
 const created = await post("/ai-fde/api/logic/create", {name: "Diff"});
 const leftSnapshots = {logic: {functions: []}};
 const rightSnapshots = {logic: {functions: [{definition: {id: "added"}}]}};
 const pushed = await post(`/ai-fde/api/logic/${created.logic.rid}/sandboxes/${created.initialSandbox.id}/push`, {snapshot: rightSnapshots.logic});
 const versionDiff = await post("/ai-fde/api/logic/diff/compute", {logicRid: created.logic.rid, leftVersionId: created.initialVersion.id, rightVersionId: pushed.newVersionId});
 expect(versionDiff.diff.functionChanges).toEqual([{type: "functionAdded", functionAdded: {logicFunctionId: "added", after: rightSnapshots.logic.functions[0]}}]);
 const snapshotDiff = await post("/ai-fde/api/logic/diff/compute-for-snapshots", {leftSnapshots, rightSnapshots});
 expect(snapshotDiff).toEqual(versionDiff);
 const same = await post("/ai-fde/api/logic/diff/compute-for-snapshots", {leftSnapshots: rightSnapshots, rightSnapshots});
 expect(same.diff.functionChanges).toEqual([]);
});
