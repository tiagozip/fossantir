import { expect, test } from "bun:test";
import { getUser } from "../lib/accounts";
import { userContext } from "../lib/current-user";
import { org } from "../lib/store";
import gatekeeper from "../services/gatekeeper";
import markings from "../services/markings";
import multipass from "../services/multipass";

const call = async (path: string, method: string, data?: unknown) => {
	const url = new URL(`http://localhost:5320/multipass/api${path}`);
	const service = path.startsWith("/authz/markings") ? markings : path.startsWith("/authz/") ? gatekeeper : multipass;
	const response = await service.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => data,
	});
	if (!response) throw new Error(`No response for ${path}`);
	const text = await response.text();
	return { status: response.status, data: text ? JSON.parse(text) : undefined };
};

test("native group administration creates, renames and preregisters", async () => {
	const created = await call("/administration/groups", "POST", {
		groupName: "native-made",
		attributes: { "multipass:description": ["from the settings app"] },
		organizationRids: [org.rid],
	});
	expect(created.status).toBe(200);
	expect(created.data.name).toBe("native-made");
	expect(created.data.attributes["multipass:description"]).toEqual(["from the settings app"]);
	const id = created.data.id as string;
	const indexed = await call("/search/v2/search", "POST", { query: "", attributeFilters: { id: [id] } });
	expect(indexed.data.values.map((v: { principal: { id: string } }) => v.principal.id)).toEqual([id]);
	const renamed = await call(`/administration/groups/${id}/name`, "POST", "native-renamed");
	expect(renamed.status).toBe(200);
	const detail = await call(`/groups/${id}`, "GET");
	expect(detail.data.name).toBe("native-renamed");
	const duplicate = await call("/administration/groups", "POST", { groupName: "native-renamed" });
	expect(duplicate.status).toBe(409);
	const prereg = await call("/preregister/users/bulk", "POST", [
		{ entityName: "pre-user", realm: "fossantir", attributes: { "multipass:email:primary": ["pre@example.com"] } },
	]);
	expect(prereg.status).toBe(200);
	expect((await getUser(prereg.data[0]))?.email).toBe("pre@example.com");
	const members = await call(`/administration/groups/${id}/members`, "POST", [prereg.data[0]]);
	expect(members.status).toBe(204);
	const listed = await call(`/administration/groups/${id}/members`, "GET");
	expect(listed.data.map((p: { id: string }) => p.id)).toEqual(prereg.data);
	const removed = await call(`/administration/groups/${id}/members`, "DELETE", [prereg.data[0]]);
	expect(removed.status).toBe(204);
	const deleted = await call(`/administration/groups/${id}`, "DELETE");
	expect(deleted.status).toBe(204);
	const gone = await call(`/groups/${id}`, "GET");
	expect(gone.status).toBe(404);
});

test("admin operations are offered to admins only", async () => {
	const admin = await call("/authz/batch/operations", "POST", ["ri.multipass..resource.admin"]);
	expect(admin.data.resourceToOperationsMap["ri.multipass..resource.admin"]).toContain("multipass:create-group");
	const outsider = { id: "x", username: "x", displayName: "x", email: "", isAdmin: false };
	const denied = await userContext.run(outsider, () => call("/authz/batch/operations", "POST", ["ri.multipass..resource.admin"]));
	expect(denied.data.resourceToOperationsMap["ri.multipass..resource.admin"]).not.toContain("multipass:create-group");
	const refused = await userContext.run(outsider, () => call("/administration/groups", "POST", { groupName: "nope" }));
	expect(refused.status).toBe(403);
});

test("group detail panels persist bulk members, contact details, expirations and attributes", async () => {
	const created = await call("/administration/groups", "POST", { groupName: "panel-group", attributes: {} });
	const id = created.data.id as string;
	const prereg = await call("/preregister/users/bulk", "POST", [
		{ entityName: "panel-user", realm: "fossantir", attributes: {} },
	]);
	const userId = prereg.data[0] as string;
	const added = await call("/administration/groups/bulk/members", "POST", {
		groupIds: [id],
		principalIds: [userId],
		expirations: { [id]: { [userId]: "2030-01-01T00:00:00Z" } },
	});
	expect(added.status).toBe(204);
	const listed = await call(`/administration/groups/${id}/members`, "GET");
	expect(listed.data.map((p: { id: string }) => p.id)).toEqual([userId]);
	const expirations = await call("/groups/expirations/members", "PUT", { groupIds: [id] });
	expect(expirations.data.expirationsByGroupId[id].expirationsByPrincipalId).toEqual({ [userId]: "2030-01-01T00:00:00Z" });
	const byPrincipal = await call("/groups/expirations/memberships", "PUT", { principalIds: [userId] });
	expect(byPrincipal.data.expirationsByPrincipalId[userId].expirationsByGroupId).toEqual({ [id]: "2030-01-01T00:00:00Z" });
	const removed = await call("/administration/groups/bulk/members/delete", "DELETE", { groupIds: [id], principalIds: [userId] });
	expect(removed.status).toBe(204);
	expect((await call(`/administration/groups/${id}/members`, "GET")).data).toEqual([]);
	expect((await call("/groups/expirations/members", "PUT", { groupIds: [id] })).data.expirationsByGroupId[id].expirationsByPrincipalId).toEqual({});
	const missing = await call("/administration/groups/bulk/members", "POST", { groupIds: ["nope"], principalIds: [userId] });
	expect(missing.status).toBe(404);

	const badContact = await call(`/groups/contact-details/groups/${id}`, "PUT", { contactPreference: "EMAIL" });
	expect(badContact.status).toBe(400);
	const contact = await call(`/groups/contact-details/groups/${id}`, "PUT", { contactPreference: "EMAIL", emailAddress: "team@example.com" });
	expect(contact.status).toBe(204);
	const details = await call("/groups/contact-details", "PUT", { groupIds: [id] });
	expect(details.data.groupContactDetails[id]).toEqual({ contactPreference: "EMAIL", emailAddress: "team@example.com" });
	await call(`/groups/contact-details/groups/${id}`, "DELETE");
	expect((await call("/groups/contact-details", "PUT", { groupIds: [id] })).data.groupContactDetails).toEqual({});

	await call(`/groups/member-expiration-settings/groups/${id}`, "PUT", { maxDurationInSeconds: 2592000 });
	const settings = await call("/groups/member-expiration-settings", "PUT", { groupIds: [id] });
	expect(settings.data.groupMemberExpirationSettings[id]).toEqual({ maxDurationInSeconds: 2592000 });

	const attrs = await call(`/administration/groups/${id}`, "PUT", {
		"multipass:description": ["described"],
		"team:cost-center": ["CC-42"],
	});
	expect(attrs.status).toBe(204);
	const detail = await call(`/groups/${id}`, "GET");
	expect(detail.data.attributes["team:cost-center"]).toEqual(["CC-42"]);
	expect(detail.data.attributes["multipass:description"]).toEqual(["described"]);
	const renamed = await call(`/administration/groups/${id}/name`, "POST", { groupName: "panel-renamed" });
	expect(renamed.status).toBe(200);
	expect((await call(`/groups/${id}`, "GET")).data.name).toBe("panel-renamed");
});

test("group managers persist through modifyGroupManagers", async () => {
	const created = await call("/administration/groups", "POST", { groupName: "managed-group", attributes: {} });
	const id = created.data.id as string;
	const user = (await call("/preregister/users/bulk", "POST", [{ entityName: "mgr-user", realm: "fossantir", attributes: {} }])).data[0];
	const modified = await call(`/administration/groups/${id}/managers`, "POST", {
		newMemberManagers: [user],
		deletedMemberManagers: [],
		newManagerManagers: [user],
		deletedManagerManagers: [],
	});
	expect(modified.status).toBe(204);
	expect((await call(`/administration/groups/${id}/member-managers`, "GET")).data.map((p: { id: string }) => p.id)).toEqual([user]);
	expect((await call(`/administration/groups/${id}/manager-managers`, "GET")).data.map((p: { id: string }) => p.id)).toEqual([user]);
	await call(`/administration/groups/${id}/managers`, "POST", { deletedManagerManagers: [user] });
	expect((await call(`/administration/groups/${id}/manager-managers`, "GET")).data).toEqual([]);
	expect((await call(`/administration/groups/${id}/member-managers`, "GET")).data).toHaveLength(1);
});

test("user administration sees realms, internal groups in search and the organization marking", async () => {
	expect((await call("/realms-scoped?username=a%40b.c", "GET")).data.entries.map((e: { realm: string }) => e.realm)).toEqual([
		"fossantir",
	]);
	expect((await call("/realms", "GET")).data.entries).toHaveLength(1);
	const created = await call("/administration/groups", "POST", { groupName: "searchable", attributes: {} });
	const found = await call("/search/v2/search", "POST", { query: "searchable", principalTypes: ["GROUP"] });
	const principal = found.data.values.find((v: { principal: { id: string } }) => v.principal.id === created.data.id).principal;
	expect(principal.attributes["multipass:realm"]).toEqual(["palantir-internal-realm"]);
	const usable = await call("/authz/markings/usable?markingTypes=CBAC&markingTypes=MANDATORY", "GET");
	const category = usable.data.categories.find((c: { id: string }) => c.id === "Organization");
	expect(category.markingType).toBe("MANDATORY");
	expect(category.markings[0].displayName).toBe(org.name);
	expect(usable.data.userMarkings).toEqual([category.markings[0].id]);
});
