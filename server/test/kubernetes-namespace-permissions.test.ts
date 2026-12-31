import { expect, test } from "bun:test";
import service from "../services/kubernetes-namespace-permissions";

const call = async (method: string, value: unknown) => {
	const url = new URL("http://localhost/ai-fde/api/k8s-namespace-permissions/k8s-namespace-grants");
	const response = await service.handle({ req: new Request(url), url, path: url.pathname, method, body: async () => value });
	if (!response) throw new Error("missing response");
	expect(response.status).toBe(200);
	return response.json();
};

test("namespace grant patches persist, isolate namespaces and remove principals", async () => {
	const first = { namespaceName: `test-${crypto.randomUUID()}` };
	const second = { namespaceName: `test-${crypto.randomUUID()}` };
	const role = "NAMESPACE_RUBIX_VIEWER";
	const user = { type: "user", user: "user-1" };
	const group = { type: "group", group: "team-2" };
	const before = await call("POST", { namespaces: [first, second] });
	expect(before.allNamespaceGrants).toEqual([
		{ namespace: first, roleGrants: { grants: {} } },
		{ namespace: second, roleGrants: { grants: {} } },
	]);
	await call("PUT", { namespace: first, addGrantPatches: { grants: { [role]: [user, group] } } });
	const added = await call("POST", { namespaces: [second, first] });
	expect(added.allNamespaceGrants[0].roleGrants.grants).toEqual({});
	expect(added.allNamespaceGrants[1].roleGrants.grants[role]).toEqual([user, group]);
	await call("PUT", { namespace: first, removeGrantPatches: { grants: { [role]: [user] } } });
	const after = await call("POST", { namespaces: [first] });
	expect(after.allNamespaceGrants[0].roleGrants.grants[role]).toEqual([group]);
});
