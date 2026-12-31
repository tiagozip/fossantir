import { expect, test } from "bun:test";
import { createOidcProvider, deleteProvider, getProvider } from "../lib/accounts";
import { dispatch, loadServices } from "../router";

await loadServices();

const call = async (method: string, path: string) => {
	const url = new URL(`http://localhost/control-panel/api${path}`);
	const response = await dispatch(new Request(url, { method }), url, url.pathname);
	expect(response).toBeDefined();
	return { status: response?.status, data: response?.status === 204 ? null : await response?.json() };
};

test("legacy multipass group AUM rules derive from and delete OIDC group mappings", async () => {
	const provider = await createOidcProvider(`AUM ${crypto.randomUUID()}`, { issuer: "https://login.example.test", clientId: crypto.randomUUID(), groupsClaim: "roles", groupMapping: { "org/analysts": "group-analysts", admins: "group-admins" } }, false);
	const rid = `ri.multipass..authentication-provider.${provider.id}`;
	try {
		const listed = await call("GET", `/multipass-group-aum-rules/providers/${rid}`);
		expect(listed.status).toBe(200);
		const entries = Object.entries(listed.data.storedRules) as [string, { groupName: string; rule: string }][];
		expect(entries).toHaveLength(2);
		const analystRule = entries.find(([, rule]) => rule.groupName === "group-analysts");
		if (!analystRule) throw new Error("Missing analyst rule");
		const [ruleRid, analysts] = analystRule;
		expect(JSON.parse(analysts.rule)).toEqual({ type: "claimValue", claimValue: { claim: "roles", value: "org/analysts" } });
		expect((await call("DELETE", `/multipass-group-aum-rules/providers/${rid}/rules/${encodeURIComponent(ruleRid)}`)).status).toBe(204);
		expect((await getProvider(provider.id))?.config.groupMapping).toEqual({ admins: "group-admins" });
		const remaining = (await call("GET", `/multipass-group-aum-rules/providers/${rid}`)).data.storedRules;
		expect(Object.values(remaining)).toEqual([expect.objectContaining({ groupName: "group-admins" })]);
		expect((await call("DELETE", `/multipass-group-aum-rules/providers/${rid}/rules/${encodeURIComponent(ruleRid)}`)).status).toBe(404);
		expect((await getProvider(provider.id))?.config.groupMapping).toEqual({ admins: "group-admins" });
	} finally {
		await deleteProvider(provider.id);
	}
});
