import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { dispatch, loadServices } from "../router";

await loadServices();

const call = async (method: string, workbook: string, branch: string, payload: unknown = {}, query = "") => {
	const path = `/ai-fde/api/workbooks/${encodeURIComponent(workbook)}/branches/${encodeURIComponent(branch)}/authoringPushEvents`;
	const url = new URL(path + query, "http://localhost");
	const req = new Request(url, { method, body: method === "GET" ? undefined : JSON.stringify(payload) });
	const response = await dispatch(req, url, url.pathname);
	if (!response) throw new Error(`unhandled ${path}`);
	expect(response.status).toBe(200);
	return response;
};

test("authoring push events persist and paginate per workbook branch", async () => {
	const workbook = `workbook-${crypto.randomUUID()}`;
	const branch = "feature/test";
	const first = await (await call("POST", workbook, branch, { commit: "a", changes: 2 })).json();
	expect(first.payload).toEqual({ commit: "a", changes: 2 });
	const second = await (await call("POST", workbook, branch, { commit: "b", changes: 1 })).json();
	expect(second.id).not.toBe(first.id);
	const persisted = await kvGet<any[]>("authoring-push-events", `${workbook}|${branch}`);
	expect(persisted?.map((event) => event.id)).toEqual([first.id, second.id]);
	const page = await (await call("GET", workbook, branch, {}, "?pageSize=1")).json();
	expect(page.events.map((event: any) => event.payload.commit)).toEqual(["a"]);
	expect(page.pageToken).toBe("1");
	const next = await (await call("GET", workbook, branch, {}, "?pageSize=1&pageToken=1")).json();
	expect(next.events[0].payload.commit).toBe("b");
	expect(next.pageToken).toBeUndefined();
	expect((await (await call("GET", workbook, "other")).json()).events).toEqual([]);
	expect((await (await call("GET", `${workbook}-other`, branch)).json()).events).toEqual([]);
});
