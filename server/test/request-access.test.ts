import { beforeAll, expect, test } from "bun:test";
import { taskOf } from "../services/approvals";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const target = "ri.foundry.main.dataset.flights";
const call = async (path: string, method: string, body: unknown) => {
	const url = new URL(path, "http://localhost");
	const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
	const response = await dispatch(req, url, path);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

test("reject access requests for missing resources or unsupported roles", async () => {
	expect((await call("/compass/api/request-access/request/missing", "POST", { title: "Missing" })).status).toBe(404);
	expect((await call(`/compass/api/request-access/request/v3/${target}`, "POST", { subRequests: [{ type: "roleGrant", roleGrant: { roles: ["compass:edit"] } }] })).status).toBe(400);
	expect((await call("/compass/api/request-access/configuration", "PUT", { resourceRids: [42] })).status).toBe(400);
});

test("submit all variants and retrieve current and historical approval requests", async () => {
	const ids: string[] = [];
	for (const [suffix, blind] of [[`/compass/api/request-access/request/${target}`, false], [`/compass/api/request-access/request/blind/${target}`, true], [`/compass/api/request-access/request/v2/${target}`, false], [`/compass/api/request-access/request/v3/${target}`, false]] as const) {
		const created = await call(suffix, "POST", { title: "Need flights", description: "Analysis" });
		expect(created.status).toBe(200);
		const request = await created.json();
		ids.push(request.rid);
		expect(request.request).toEqual({ resourceRid: target, blind, description: "Analysis" });
		expect(taskOf(request.rid)?.status).toBe("PENDING_APPROVAL");
	}
	const accessRequestRid = ids[3];
	const detail = async (path: string, body: unknown) => {
		const response = await call(path, "PUT", body);
		expect(response.status).toBe(200);
		return response.json();
	};
	expect((await detail("/compass/api/request-access", { accessRequestRids: ids })).accessRequests.map((entry: { rid: string }) => entry.rid)).toEqual(ids);
	const legacyUpdate = await detail(`/compass/api/request-access/${accessRequestRid}`, { title: "Flights for analysis" });
	expect(legacyUpdate.accessRequest).toMatchObject({ version: "2", title: "Flights for analysis" });
	const subRequestRid = legacyUpdate.accessRequest.subRequests[0].id;
	const v2Update = await detail(`/compass/api/request-access/v2/${accessRequestRid}`, { subRequestUpdates: [{ type: "removeSubRequest", removeSubRequest: { rid: subRequestRid } }] });
	expect(v2Update.accessRequest).toMatchObject({ version: "3", subRequests: [] });
	expect((await detail("/compass/api/request-access/v2", { accessRequestRids: [accessRequestRid] })).accessRequests).toEqual([v2Update.accessRequest]);
	const history = await detail("/compass/api/request-access/versioned", { accessRequestVersions: [{ accessRequestRid, version: "1" }] });
	expect(history.accessRequests).toMatchObject([{ title: "Need flights", version: "1", subRequests: [{ id: subRequestRid }] }]);
	expect((await call(`/compass/api/request-access/v2/${accessRequestRid}`, "PUT", { version: "1", title: "stale edit" })).status).toBe(409);
	expect((await detail("/compass/api/request-access/v2", { accessRequestRids: [accessRequestRid, "missing"] })).accessRequests).toEqual([v2Update.accessRequest]);
	expect((await detail("/compass/api/request-access/versioned", { accessRequestVersions: [{ accessRequestRid, version: "999" }] })).accessRequests).toEqual([]);
	const config = await detail("/compass/api/request-access/configuration", { resourceRids: [target, "missing"] });
	expect(config.configurations).toEqual({ [target]: { resourceRid: target, requestableRoles: ["compass:view"] } });
	const details = { type: "roleGrant", roleGrant: { roles: ["compass:view"] } };
	const added = await detail(`/compass/api/request-access/v2/${accessRequestRid}`, { version: "3", subRequestUpdates: [{ type: "addSubRequest", addSubRequest: { details } }] });
	expect(added.accessRequest.version).toBe("4");
	expect(added.accessRequest.subRequests).toHaveLength(1);
	const rid = added.accessRequest.subRequests[0].id;
	const edited = await detail(`/compass/api/request-access/v2/${accessRequestRid}`, { version: "4", description: "Revised analysis", subRequestUpdates: [{ type: "editSubRequest", editSubRequest: { rid, editSubRequestDetails: details } }] });
	expect(edited.accessRequest).toMatchObject({ version: "5", request: { description: "Revised analysis" }, subRequests: [{ id: rid, version: "5" }] });
	const previous = await detail("/compass/api/request-access/versioned", { accessRequestVersions: [{ accessRequestRid, version: "4" }] });
	expect(previous.accessRequests).toMatchObject([{ version: "4", request: { description: "Analysis" }, subRequests: [{ id: rid, version: "4" }] }]);
	expect((await call(`/compass/api/request-access/v2/${accessRequestRid}`, "PUT", { version: "5", subRequestUpdates: [{ type: "removeSubRequest", removeSubRequest: { rid: "missing" } }] })).status).toBe(400);
	expect((await detail("/compass/api/request-access/v2", { accessRequestRids: [accessRequestRid] })).accessRequests).toEqual([edited.accessRequest]);
});
