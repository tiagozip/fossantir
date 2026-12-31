import { beforeAll, expect, test } from "bun:test";
import { migrate, pg } from "../db";
import { dispatch, loadServices } from "../router";

beforeAll(async () => {
	await migrate();
	await loadServices();
});
const request = async (method: string, path: string, value: unknown = {}, base = "/aip-assist/api") => {
	const url = new URL(`http://localhost${base}${path}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: method === "GET" || method === "DELETE" ? undefined : JSON.stringify(value),
	});
	const response = await dispatch(req, url, url.pathname);
	if (!response) throw new Error(`Unhandled ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};

for (const base of ["/aip-assist/api", "/documentation/api"]) {
 test(`documentation lifecycle reads shared persisted documents and associations through ${base}`, async () => {
	const call = (method: string, path: string, value: unknown = {}, targetBase = base) => request(method, path, value, targetBase);
	const source = `notepad-${crypto.randomUUID()}`;
	const created = await call("POST", "/documentation/create", { name: "Flight docs", source: { type: "notepad", notepad: { notepadRid: source } } });
	const rid = created.documentationRid;
	expect((await call("GET", `/documentation/${rid}`)).documentation.name).toBe("Flight docs");
	await call("PUT", `/documentation/${rid}`, { name: "Flight manual" });
	expect((await call("GET", `/documentation/${rid}`)).documentation.name).toBe("Flight manual");
	const otherBase = base === "/aip-assist/api" ? "/documentation/api" : "/aip-assist/api";
	expect((await call("GET", `/documentation/${rid}`, {}, otherBase)).documentation.name).toBe("Flight manual");
	expect((await call("GET", `/documentation/source/${source}`)).documentationRid).toBe(rid);
	expect((await call("GET", "/documentation/list")).documentations).toContainEqual(expect.objectContaining({ rid, name: "Flight manual" }));
	await call("PUT", `/documentation/${rid}/document/boarding`, { text: "Boarding procedures", reference: { url: "https://localhost/boarding" } });
	await call("PUT", `/documentation/${rid}/document/baggage`, { text: "Baggage rules" });
	const selected = await call("PUT", `/documentation/${rid}/documents`, { documentNames: ["boarding"] });
	expect(selected.documents).toEqual([{ name: "boarding", text: "Boarding procedures", reference: { url: "https://localhost/boarding" } }]);
	const search = await call("POST", "/documentation/search-custom-docs", { query: "boarding", documentationRids: [rid] });
	expect(search.results).toHaveLength(1);
	expect(search.results[0].documentName).toBe("boarding");
	expect((await call("POST", "/documentation/search-custom-docs", { query: "BOARDING", documentationRids: [rid] })).results).toEqual(search.results);
	expect((await call("POST", "/documentation/search-custom-docs", { query: "boarding", documentationRids: ["missing"] })).results).toEqual([]);
	expect((await call("POST", "/documentation/search-custom-docs", { query: "", documentationRids: [rid], resultCountLimit: 1 })).results).toHaveLength(1);
	expect((await call("GET", "/documentation/sync-status?documentationRids=missing")).statuses).toEqual({});
	await call("PUT", `/documentation/${rid}/document/boarding`, { text: "Updated boarding instructions" });
	expect((await call("PUT", `/documentation/${rid}/documents`, { documentNames: ["boarding"] })).documents).toEqual([{ name: "boarding", text: "Updated boarding instructions" }]);
	expect((await call("GET", `/documentation/sync-status?documentationRids=${rid}`)).statuses[rid].documentCount).toBe(2);
	expect((await call("GET", `/documentation/notepad/${source}/enabled`)).enabled).toBe(true);
	const sibling = await call("POST", "/documentation/create", { name: "Independent manual", sourceRid: `${source}-other` });
	const siblingRid = sibling.documentationRid;
	await call("PUT", `/documentation/${siblingRid}/document/boarding`, { text: "Independent boarding instructions" });
	expect((await call("PUT", `/documentation/${siblingRid}/documents`, { documentNames: ["boarding"] })).documents).toEqual([{ name: "boarding", text: "Independent boarding instructions" }]);
	expect((await call("GET", `/documentation/sync-status?documentationRids=${rid}&documentationRids=${siblingRid}`)).statuses).toEqual({
		[rid]: { status: "SYNCED", documentCount: 2 },
		[siblingRid]: { status: "SYNCED", documentCount: 1 },
	});
	await call("DELETE", `/documentation/${rid}/document/boarding`);
	expect((await call("PUT", `/documentation/${rid}/documents`, { documentNames: ["boarding"] })).documents).toEqual([]);
	await call("DELETE", `/documentation/${rid}`);
	expect((await call("GET", `/documentation/notepad/${source}/enabled`)).enabled).toBe(false);
	expect((await call("GET", `/documentation/source/${source}`)).documentationRid).toBeNull();
	expect((await call("POST", "/documentation/search-custom-docs", { query: "baggage", documentationRids: [rid] })).results).toEqual([]);
	expect(await pg`select name from aip_assist_documents where documentation_rid = ${rid}`).toHaveLength(0);
	expect(await pg`select rid from aip_assist_documentation where rid = ${rid}`).toHaveLength(0);
	expect((await call("GET", "/documentation/list")).documentations.some((entry: { rid: string }) => entry.rid === rid)).toBe(false);
	expect((await call("PUT", `/documentation/${siblingRid}/documents`, { documentNames: ["boarding"] })).documents).toEqual([{ name: "boarding", text: "Independent boarding instructions" }]);
	expect((await call("POST", "/documentation/search-custom-docs", { query: "boarding", documentationRids: [rid, siblingRid] })).results.map((entry: { documentationRid: string }) => entry.documentationRid)).toEqual([siblingRid]);
	await call("DELETE", `/documentation/${siblingRid}`);
 });
}
