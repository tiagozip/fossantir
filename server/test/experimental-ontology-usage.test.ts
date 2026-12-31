import { beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { currentUser } from "../lib/current-user";
import { dispatch, loadServices } from "../router";
import { allActionTypes } from "../services/objects-writeback";

beforeAll(loadServices);
const call = async (method: string, path: string, body: unknown = {}) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const res = await dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), url, url.pathname);
	if (!res) throw new Error(`unhandled ${path}`);
	expect(res.status).toBe(200);
	return res.json();
};

test("usage report, filtered usage, summary, deprecation and action provenance", async () => {
	const rid = `ri.ontology.main.object-type.${crypto.randomUUID()}`;
	const other = `ri.ontology.main.object-type.${crypto.randomUUID()}`;
	const event = { objectTypeRid: rid, ontologyEntity: { type: "objectType", objectType: rid }, usageType: "READ", userId: "reporter", userAgent: "web", day: "2026-11-15", count: 3, endpointStatus: "DEPRECATED", backend: "PHONOGRAPH" };
	await call("POST", "/usage/reportUsageMetadata", { events: [event, { ...event, objectTypeRid: other, ontologyEntity: { type: "objectType", objectType: other }, count: 8 }] });
	const filter = { ontologyEntity: { type: "objectType", objectType: rid }, userIds: [], userAgents: [], usageTypes: ["READ"] };
	const daily = await call("PUT", "/usage/search/getUsage", filter);
	expect(daily.usagePerDay["2026-11-15"]).toBe(3);
	expect(daily.topUsageByUser.reporter.uniqueUsersCount).toBe(1);
	const v2 = await call("PUT", "/usage/search/getUsageV2", { ontologyEntityIdentifiers: { type: "objectTypeRids", objectTypeRids: [rid, other] }, usageTypes: ["READ"], userIds: [], userAgents: [] });
	expect(v2.topUsageByObjectType[rid].usageByType.READ).toBe(3);
	expect(v2.topUsageByObjectType[other].usageByType.READ).toBe(8);
	const deprecation = await call("PUT", "/usage/search/getDeprecationUsage", { ...filter, endpointStatus: ["DEPRECATED"], backends: ["PHONOGRAPH"] });
	expect(deprecation.usageByEndpointStatus.DEPRECATED).toBe(3);
	const search = await call("PUT", "/usage/search", { ...filter });
	expect(search.actionTypeUsage).toMatchObject([{ objectTypeRid: rid, count: 3 }]);
	const action = allActionTypes()[0];
	const status = await call("POST", "/usage/checkActionTypeProvenanceStatus", { actionTypeRids: [action.metadata.rid, "unknown"] });
	expect(status.provenanceStatusByActionType[action.metadata.rid].type).toBe("noFunctionRules");
	expect(status.provenanceStatusByActionType.unknown.type).toBe("unknown");
});

test("organization settings persist and user settings inherit membership", async () => {
	const org = createOrganization("Usage test").rid;
	setOrganizationMembers(org, [currentUser().id]);
	const before = await call("POST", `/usage/getSettings/organization/${org}`);
	await call("POST", `/usage/setSettings/organization/${org}`, { enabled: !before.enabled, samplingRate: 0.4 });
	const after = await call("POST", `/usage/getSettings/organization/${org}`);
	expect(after).toEqual({ enabled: !before.enabled, samplingRate: 0.4 });
	const user = await call("POST", "/usage/getSettings/user");
	expect(user.enabled).toBe(!before.enabled);
});
