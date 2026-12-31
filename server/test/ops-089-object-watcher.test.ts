import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { me } from "../lib/store";
import watcher from "../services/object-set-watcher";

test("batchEnableWatcher persists distinct requests per ontology branch", async () => {
	const branch = `branch-${crypto.randomUUID()}`;
	const path = "/object-set-watcher/api/object-set-watcher/batchEnableWatcher";
	const url = new URL(`http://localhost${path}`);
	const request = { requests: [{ objectSet: "set-a" }, { objectSet: "set-b" }], ontologyBranchRid: branch };
	const response = await watcher.handle({ method: "POST", path, url, req: new Request(url, { method: "POST" }), body: async () => request });
	expect(response?.status).toBe(204);
	let stored: any;
	for (let i = 0; i < 50; i++) {
		stored = await kvGet("object-set-watcher", "watchers");
		if (stored?.entries?.some(([scope]: [string]) => scope === JSON.stringify([me.id, branch, "v1"]))) break;
		await Bun.sleep(10);
	}
	const entry = stored.entries.find(([scope]: [string]) => scope === JSON.stringify([me.id, branch, "v1"]));
	expect(entry[1].map((pair: any) => pair[1])).toEqual(request.requests);
});
