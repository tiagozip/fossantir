import { expect, test } from "bun:test";
import { kvGet, kvSet } from "../db";
import { dispatch, loadServices } from "../router";
import { reloadInterventionState } from "../services/interventions";

await loadServices();

const call = async (method: string, suffix: string, payload?: unknown) => {
	const url = new URL(`http://localhost/interventions/api${suffix}`);
	const request = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: payload === undefined ? undefined : JSON.stringify(payload),
	});
	const response = await dispatch(request, url, url.pathname);
	if (!response) throw new Error(`unhandled ${method} ${suffix}`);
	expect(response.status).toBeLessThan(300);
	return response;
};
const data = async (method: string, suffix: string, payload?: unknown) => (await call(method, suffix, payload)).json();

test("intervention resources support CRUD, batch, search, stats, ignore and reassign", async () => {
	const original = structuredClone(await reloadInterventionState());
	try {
		const rid = original.interventions[0].rid;
		const single = "ri.foundry.main.dataset.carriers";
		const batchEntry = "ri.foundry.main.dataset.routes";
		expect((await data("PUT", `/interventions/${rid}/resources`, { id: single, status: "PENDING", assigneeIds: ["owner-1"] })).id).toBe(single);
		expect((await data("PUT", `/interventions/${rid}/resources`, { id: single, status: "COMPLETE" })).assigneeIds).toEqual(["owner-1"]);
		expect((await data("PUT", `/interventions/${rid}/resources`, { id: single, status: "PENDING" })).assigneeIds).toEqual(["owner-1"]);
		expect((await data("PUT", `/interventions/${rid}/resources/batch`, { resources: [{ id: batchEntry, status: "COMPLETE" }] })).values[0].id).toBe(batchEntry);
		expect((await data("GET", `/interventions/${rid}/resources/${single}`)).status).toBe("PENDING");
		expect(await data("POST", `/interventions/${rid}/resources/batch`, { resourceIdentifiers: [] })).toEqual({ resources: {}, entries: {} });
		expect((await data("POST", `/interventions/${rid}/resources/batch`, { resourceIdentifiers: [single, batchEntry] })).entries[batchEntry].status).toBe("COMPLETE");
		expect((await data("POST", `/interventions/${rid}/resources/batch`, { resourceIdentifiers: [single] })).entries[batchEntry]).toBeUndefined();
		expect((await data("POST", `/interventions/${rid}/resourceIdentifiers`, { status: "COMPLETE" })).values).toContain(batchEntry);
		expect((await data("POST", `/interventions/${rid}/resourceIdentifiers`, { status: "COMPLETE" })).values).not.toContain(single);
		expect((await data("POST", `/interventions/${rid}/resources`, { status: "PENDING" })).values.some((item: { id: string }) => item.id === single)).toBe(true);
		expect((await data("POST", `/interventions/${rid}/v2/resources`, { pageSize: 1 })).values).toHaveLength(1);
		expect((await data("POST", `/interventions/${rid}/resources/search`, { searchText: "routes" })).values.map((item: { id: string }) => item.id)).toEqual([batchEntry]);
		await call("PUT", `/interventions/${rid}/resources/ignored`, { idsToIgnore: [single] });
		expect((await data("POST", `/interventions/${rid}/stats/calculate`, {})).stats.numPendingResources.ignored).toBe(1);
		expect((await data("POST", `/interventions/${rid}/stats/search`, { searchQuery: { ignored: true } })).stats.numPendingResources.ignored).toBe(1);
		await call("PUT", `/interventions/${rid}/resources/reassign/${single}`, { assignees: ["user-single"] });
		expect((await data("GET", `/interventions/${rid}/resources/${single}`)).assigneeIds).toEqual(["user-single"]);
		await call("PUT", `/interventions/${rid}/resources/reassign`, { resourceIds: [single, batchEntry], assignees: ["user-bulk"] });
		expect((await data("GET", `/interventions/${rid}/resources/${batchEntry}`)).assigneeIds).toEqual(["user-bulk"]);
		const firstPage = await data("POST", `/interventions/${rid}/v2/resources`, { pageSize: 1, status: "COMPLETE" });
		expect(firstPage.values).toHaveLength(1);
		const nextPage = await data("POST", `/interventions/${rid}/v2/resources`, { pageSize: 1, status: "COMPLETE", pageToken: firstPage.nextPageToken });
		expect(nextPage.values[0].id).not.toBe(firstPage.values[0].id);
		expect(nextPage.values[0].status).toBe("COMPLETE");
		await call("DELETE", `/interventions/${rid}/resources/${batchEntry}`);
		const deletedUrl = new URL(`http://localhost/interventions/api/interventions/${rid}/resources/${batchEntry}`);
		const deleted = await dispatch(new Request(deletedUrl), deletedUrl, deletedUrl.pathname);
		if (!deleted) throw new Error("unhandled deleted resource");
		expect(deleted.status).toBe(404);
		expect((await deleted.json()).errorName).toBe("InterventionsService:ResourceNotFound");
		expect((await data("POST", `/interventions/${rid}/resourceIdentifiers`, {})).values).not.toContain(batchEntry);
		expect((await data("POST", `/interventions/${rid}/v2/resources`, { searchQuery: { status: "COMPLETE" } })).values.map((item: { id: string }) => item.id)).not.toContain(batchEntry);
		const persisted = await kvGet<typeof original>("interventions", "state");
		const saved = persisted?.interventions.find((item) => item.rid === rid);
		expect(saved?.resources.find((item) => item.id === single)).toMatchObject({ status: "PENDING", assigneeIds: ["user-bulk"] });
		expect(saved?.resources.some((item) => item.id === batchEntry)).toBe(false);
	} finally {
		await kvSet("interventions", "state", original);
		await reloadInterventionState();
	}
});
