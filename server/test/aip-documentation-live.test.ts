import { expect, test } from "bun:test";
import service from "../services/aip-assist";

const call = async (method: string, suffix: string, value: unknown = {}) => {
	const url = new URL(`http://localhost/aip-assist/api${suffix}`);
	const response = await service.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => value });
	if (!response) throw new Error(`Unhandled ${suffix}`);
	expect(response.status).toBe(200);
	return response.json();
};

test("documentation and documents persist, filter, search and cascade delete", async () => {
	const source = `source-${crypto.randomUUID()}`;
	const created = await call("POST", "/documentation/create", { name: "Flight docs", source: { type: "compass", compass: { parentRid: source } } });
	const rid = created.documentationRid;
	const root = `/documentation/${rid}`;
	expect((await call("GET", root)).documentation.name).toBe("Flight docs");
	await call("PUT", root, { name: "Flight manual" });
	expect((await call("GET", root)).documentation.name).toBe("Flight manual");
	expect((await call("GET", `/documentation/source/${source}`)).documentationRid).toBe(rid);
	expect((await call("GET", "/documentation/list")).documentations.some((doc: { rid: string }) => doc.rid === rid)).toBe(true);
	await call("PUT", `${root}/document/boarding`, { text: "Boarding procedures", reference: { url: "https://localhost/boarding" } });
	await call("PUT", `${root}/document/baggage`, { text: "Baggage rules" });
	const selected = await call("PUT", `${root}/documents`, { documentNames: ["boarding"] });
	expect(selected.documents.map((doc: { name: string }) => doc.name)).toEqual(["boarding"]);
	expect(selected.documents[0].text).toBe("Boarding procedures");
	const search = await call("POST", "/documentation/search-custom-docs", { query: "boarding", documentationRids: [rid] });
	expect(search.results).toHaveLength(1);
	expect(search.results[0].documentName).toBe("boarding");
	expect((await call("GET", `/documentation/sync-status?documentationRids=${rid}`)).statuses[rid].documentCount).toBe(2);
	expect((await call("GET", `/documentation/notepad/${source}/enabled`)).enabled).toBe(true);
	expect((await call("POST", "/documentation/check-custom-docs-availability", { documentationRids: [rid] })).available).toBe(true);
	await call("DELETE", `${root}/document/boarding`);
	expect((await call("POST", "/documentation/search-custom-docs", { query: "boarding", documentationRids: [rid] })).results).toEqual([]);
	await call("DELETE", root);
	expect((await call("POST", "/documentation/check-custom-docs-availability", { documentationRids: [rid] })).available).toBe(false);
	expect((await call("GET", `/documentation/notepad/${source}/enabled`)).enabled).toBe(false);
});
