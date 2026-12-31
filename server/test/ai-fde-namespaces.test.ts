import { expect, test } from "bun:test";
import { kvSet } from "../db";
import { coreNamespace } from "../lib/fusion-functions";
import { aiFdeNamespaces } from "../services/ai-fde-namespaces";

const call = async () => {
	const url = new URL("http://localhost/ai-fde/api/namespaces");
	const response = await aiFdeNamespaces.handle({
		path: url.pathname,
		url,
		method: "GET",
		req: new Request(url),
		body: async () => ({}),
	});
	expect(response?.status).toBe(200);
	return response?.json();
};

test("namespaces expose the executable Fusion function registry and saved experiments", async () => {
	await kvSet("fusion", "enabled-experimental", ["array-formulas"]);
	const result = await call();
	const core = result.namespaces.find((namespace: { identifier: string }) => namespace.identifier === coreNamespace);
	expect(core.functions.find((fn: { name: string }) => fn.name === "SUM").signature.returns).toBe("NUMBER");
	expect(core.functions.length).toBeGreaterThan(70);
	expect(result.enabledExperimental).toEqual(["array-formulas"]);
	await kvSet("fusion", "enabled-experimental", ["lookup-v2", "array-formulas"]);
	expect((await call()).enabledExperimental).toEqual(["lookup-v2", "array-formulas"]);
});
