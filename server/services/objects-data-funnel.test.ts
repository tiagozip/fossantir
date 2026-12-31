import { describe, expect, test } from "bun:test";
import svc from "./objects-data-funnel";

const call = async (path: string, body?: any) => {
	const ctx = {
		path: `/objects-data-funnel/api${path}`,
		method: "POST",
		body: async () => body,
	} as any;
	return svc.handle(ctx);
};

describe("objects-data-funnel", () => {
	test("status/object-type returns empty statuses", async () => {
		const res = await call("/status/object-type", { objectTypes: [] });
		expect(res?.status).toBe(200);
		const json = await res?.json();
		expect(json).toEqual({ statuses: [] });
	});

	test("declared schema of an ontology direct source lists the key and derived fields", async () => {
		const res = await svc.handle({
			path: "/objects-data-funnel/api/direct/write/ri.ontology.main.direct-source.flights/declared-schema",
			method: "GET",
			body: async () => undefined,
		} as any);
		expect(res?.status).toBe(200);
		const json = await res?.json();
		const names = json.fieldSchemaList.map((field: { name: string }) => field.name);
		expect(names).toContain("flight_id");
		expect(names).toContain("route");
	});

	test("declared schema of an unknown direct source is a 404", async () => {
		const res = await svc.handle({
			path: "/objects-data-funnel/api/direct/write/ri.ontology.main.direct-source.nope/declared-schema",
			method: "GET",
			body: async () => undefined,
		} as any);
		expect(res?.status).toBe(404);
	});
});
