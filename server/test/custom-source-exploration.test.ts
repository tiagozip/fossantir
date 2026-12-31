import { expect, test } from "bun:test";
import magritte, { saveSources, sources } from "../services/magritte-coordinator";

const call = async (sourceId: string, request: unknown) => {
	const path = `/magritte-coordinator/api/explore/custom/${sourceId}/custom-request`;
	const url = new URL(path, "http://localhost");
	const response = await magritte.handle({ path, url, method: "POST", req: new Request(url, { method: "POST" }), body: async () => ({ request }) });
	expect(response).toBeDefined();
	return response!;
};

test("custom source exploration filters persisted source objects and describes its configuration", async () => {
	const rid = `ri.magritte.main.source.${crypto.randomUUID()}`;
	const timestamp = new Date().toISOString();
	sources.push({ rid, name: "Accounting", description: "Local accounting catalog", parentRid: null, sourceType: "ERP", config: { sapObjects: ["ACCOUNT", "ACCOUNT_LINE", "PAYMENT"], contexts: ["finance"], features: ["preview"] }, agentRids: [], createdBy: "test", createdAt: timestamp, updatedAt: timestamp });
	await saveSources();
	const response = await call(rid, { type: "getSapObjects", getSapObjects: { queryString: "account", resultSetLimit: 1 } });
	expect(response.status).toBe(200);
	expect((await response.json()).response.getSapObjects.sapObjects.map((object: { objName: string }) => object.objName)).toEqual(["ACCOUNT"]);
	const about = await (await call(rid, { type: "getAboutText" })).json();
	expect(about.response.getAboutText.text).toBe("Local accounting catalog");
	expect((await call("missing", { type: "getSapObjects" })).status).toBe(404);
	sources.splice(sources.findIndex((source) => source.rid === rid), 1);
	await saveSources();
});
