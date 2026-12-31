import { expect, spyOn, test } from "bun:test";
import { assignTrackTask } from "../../web/gotham/gaia-track-actions";
import { registerTaskingSeed } from "../lib/tasking-seed";
import { ontologyV2ActionsService } from "../services/ontology-v2-actions";
import objects from "../services/ontology-v2-objects";

const track = { key: '["fleet","14"]', name: "Van 14", type: "Delivery van", source: "City deliveries", id: "14", lat: 42, lon: -71, updatedAt: "", stale: false, properties: [] };

test("assign a task with its track identity and read it back from the tasking board", async () => {
	registerTaskingSeed();
	const fetcher = spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
		const req = new Request(new URL(String(url), "http://localhost"), init);
		const response = await ontologyV2ActionsService.handle({ req, method: req.method, url: new URL(req.url), path: String(url), body: () => req.json() });
		if (!response) throw new Error("Unhandled task action");
		return response;
	});
	try {
		await expect(assignTrackTask(track, "   ", "jo")).rejects.toThrow();
		expect(fetcher).not.toHaveBeenCalled();
		const title = `Collect parcel ${crypto.randomUUID()}`;
		await assignTrackTask(track, ` ${title} `, "jo");
		const url = new URL("http://localhost/api/v2/ontologies/default/objects/tasks/search");
		const result = await objects.handle({ req: new Request(url), method: "POST", path: url.pathname, url, body: async () => ({ where: { type: "eq", field: "title", value: title } }) });
		if (!result) throw new Error("Unhandled task search");
		expect((await result.json()).data[0]).toMatchObject({ title, assignee: "jo", status: "todo", description: expect.stringContaining(track.key) });
	} finally {
		fetcher.mockRestore();
	}
});
