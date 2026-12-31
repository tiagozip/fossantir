import { describe, expect, test } from "bun:test";
import highburySearchNodeMasterApi from "./highbury-search-node-master-api";

describe("highburySearchNodeMasterApi", () => {
	test("returns 404 HighburySearchNodeMaster:EndpointNotFound for requests under its prefix", async () => {
		const req1 = {
			path: "/hb-search-node-master/api",
		} as any;
		const res1 = (await highburySearchNodeMasterApi.handle(req1)) as Response;
		expect(res1).toBeDefined();
		expect(res1.status).toBe(404);
		expect(await res1.json()).toMatchObject({
			errorCode: "NOT_FOUND",
			errorName: "Default:NotFound",
			parameters: { service: "HighburySearchNodeMaster" },
		});

		const req2 = {
			path: "/hb-search-node-master/api/nodes/ri.highbury.main.node.missing",
		} as any;
		const res2 = (await highburySearchNodeMasterApi.handle(req2)) as Response;
		expect(res2).toBeDefined();
		expect(res2.status).toBe(404);
		expect(await res2.json()).toMatchObject({
			errorCode: "NOT_FOUND",
			errorName: "Default:NotFound",
			parameters: { service: "HighburySearchNodeMaster" },
		});
	});

	test("returns undefined for requests outside its prefix", async () => {
		const req = {
			path: "/other",
		} as any;
		const res = await highburySearchNodeMasterApi.handle(req);
		expect(res).toBeUndefined();
	});
});
