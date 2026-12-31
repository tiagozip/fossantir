import { expect, test } from "bun:test";
import gateway from "../services/graphql-gateway";

test("graphql resolves the workflow editor ResourceMainBranchProtectionQuery", async () => {
	const url = new URL("http://localhost/graphql-gateway/api/bulk");
	const input = {
		operations: {},
		requests: [
			{
				hash: "53825ee20e17bb54b7281874df5264b466b06b516546e4210502e607d0f66220",
				name: "ResourceMainBranchProtectionQuery",
				variables: { rid: "ri.compass.main.folder.datasets" },
			},
		],
	};
	const res = await gateway.handle({
		path: url.pathname,
		url,
		method: "POST",
		req: new Request(url, { method: "POST", body: JSON.stringify(input) }),
		body: async () => input,
	});
	const text = await (res as Response).text();
	expect(text).not.toContain("PersistedQueryNotFound");
	expect(text).toContain('"isProtected":false');
});
