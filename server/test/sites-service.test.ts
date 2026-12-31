import { describe, expect, test } from "bun:test";
import type { Ctx } from "../router";
import sitesService from "../services/sites-service";

const request = async (path: string, method = "GET", bodyObj?: any) => {
	const url = new URL(`http://localhost${path}`);
	const ctx: Ctx = {
		path,
		url,
		method,
		req: new Request(url, { method, body: bodyObj ? JSON.stringify(bodyObj) : undefined }),
		body: async () => bodyObj,
	};
	return sitesService.handle(ctx);
};

describe("sites-service", () => {
	test("manages static sites", async () => {
		const api = "/sites-service/api";
		
		const get1 = await request(`${api}/sites`);
		expect(get1?.status).toBe(200);
		const get1Json = await get1?.json();
		expect(get1Json).toEqual({ values: [], nextPageToken: null });

		const post1 = await request(`${api}/sites`, "POST", { name: "Test Site", description: "Test Description" });
		expect(post1?.status).toBe(200);
		const post1Json = await post1?.json();
		expect(post1Json.name).toBe("Test Site");
		expect(post1Json.description).toBe("Test Description");
		const siteRid = post1Json.rid;

		const get2 = await request(`${api}/sites`);
		const get2Json = await get2?.json();
		expect(get2Json.values.length).toBe(1);
		expect(get2Json.values[0].rid).toBe(siteRid);

		const getSite = await request(`${api}/sites/${encodeURIComponent(siteRid)}`);
		expect(getSite?.status).toBe(200);
		const getSiteJson = await getSite?.json();
		expect(getSiteJson.rid).toBe(siteRid);

		const getDeployments = await request(`${api}/sites/${encodeURIComponent(siteRid)}/deployments`);
		expect(getDeployments?.status).toBe(200);
		const getDeploymentsJson = await getDeployments?.json();
		expect(getDeploymentsJson).toEqual({ values: [], nextPageToken: null });

		const unknownRid = "ri.sites.main.site.unknown";
		const getUnknown = await request(`${api}/sites/${encodeURIComponent(unknownRid)}`);
		expect(getUnknown?.status).toBe(404);
		const getUnknownJson = await getUnknown?.json();
		expect(getUnknownJson.errorCode).toBe("NOT_FOUND");
		
		const getUnknownDeployments = await request(`${api}/sites/${encodeURIComponent(unknownRid)}/deployments`);
		expect(getUnknownDeployments?.status).toBe(404);

		const putSite = await request(`${api}/sites/${encodeURIComponent(siteRid)}`, "PUT");
		expect(putSite?.status).toBe(404);

		const unknownPath = await request(`${api}/unknown`);
		expect(unknownPath?.status).toBe(404);
	});
});
