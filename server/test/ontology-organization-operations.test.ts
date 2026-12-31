import { expect, test } from "bun:test";
import { createOrganization, deleteOrganization, setOrganizationMembers } from "../lib/access";
import { currentUser } from "../lib/current-user";
import organization from "../services/ontology-organization";

const call = async (method: string, path: string, value: unknown = {}) => {
	const url = new URL(`http://localhost${organization.prefix}${path}`);
	const response = await organization.handle({
		path: url.pathname, url, method,
		req: new Request(url, { method }),
		body: async () => value,
	});
	expect(response).toBeDefined();
	return response!;
};

test("organization settings persist per organization and user lookup resolves membership", async () => {
	const first = createOrganization("Ontology settings first");
	const second = createOrganization("Ontology settings second");
	const settings = { usage: { usageEnabled: true }, controls: { proposals: "review" } };
	expect((await call("PUT", `/setSettings/${first.rid}`, settings)).status).toBe(204);
	expect(await (await call("POST", `/getSettings/${first.rid}`)).json()).toEqual(settings);
	expect(await (await call("POST", `/getSettings/${second.rid}`)).json()).toEqual({ usage: { usageEnabled: false } });
	setOrganizationMembers(first.rid, [currentUser().id]);
	expect(await (await call("POST", "/getSettings/user")).json()).toEqual(settings);
	expect((await call("POST", `/getSettings/${second.rid}`)).status).toBe(403);
	deleteOrganization(first.rid);
	deleteOrganization(second.rid);
});

test("setSettings replaces the saved configuration and rejects an invalid replacement", async () => {
	const target = createOrganization("Ontology settings replacement");
	const endpoint = `/ai-fde/api/organization/setSettings/${target.rid}`;
	const path = endpoint.slice(organization.prefix.length);
	try {
		expect((await call("PUT", path, { usage: { usageEnabled: true }, controls: { proposals: "review" } })).status).toBe(204);
		const replacement = { usage: { usageEnabled: false } };
		expect((await call("PUT", path, replacement)).status).toBe(204);
		expect((await call("PUT", path, { usage: { usageEnabled: "yes" } })).status).toBe(400);
		expect(await (await call("POST", `/getSettings/${target.rid}`)).json()).toEqual(replacement);
	} finally {
		deleteOrganization(target.rid);
	}
});
