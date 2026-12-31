import { expect, test } from "bun:test";
import service from "../services/row-level-policy-service-api";

const userId = `granular-${crypto.randomUUID()}`;
const call = async (method: string, path: string, body?: unknown, status = 200) => {
	const url = new URL(`/row-level-policy-service/api${path}`, "http://localhost");
	const response = await service.handle({ path: url.pathname, url, method, req: new Request(url, { method, headers: { "On-Behalf-Of": userId } }), body: async () => body });
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	expect(response.status).toBe(status);
	return response;
};
const policy = { condition: { type: "comparison", comparison: {
	left: { type: "userProperty", userProperty: { type: "userAttributes", userAttributes: { attributeKey: "region" } } },
	operator: "INTERSECTS", right: { type: "constant", constant: { type: "stringList", stringList: { value: ["west"] } } },
} } };

test("granular policies evaluate user facts and retain versioned decisions", async () => {
	const rid = `test-${crypto.randomUUID()}`;
	const resource = `/granular-permissions/resources/${rid}`;
	const attach = (value: unknown) => call("POST", `${resource}/operations/gps%3Aview`, value);
	const latest = async () => (await call("GET", resource)).json();
	await attach(policy);
	const version = await latest();
	expect(typeof version).toBe("string");
	const compare = "/granular-permissions/policy/has-operation";
	const evaluate = `/granular-permissions/resources/${rid}/versions/${version}/operations/gps%3Aview/evaluate`;
	const single = `/granular-permissions/resources/${rid}/versions/${version}/operations/gps%3Aview/has-operation`;
	const batch = `/granular-permissions/resources/${rid}/versions/${version}/operations/gps%3Aview/has-operations`;
	const read = `/granular-permissions/resources/${rid}/versions/${version}/operations/gps%3Aview`;
	expect(await (await call("GET", read)).json()).toEqual(policy);
	for (const [region, allowed] of [["west", true], ["east", false]] as const) {
		const values = { [userId]: { attributes: { region: [region] } } };
		await call("PUT", "/granular-permissions/attributes/batch/set", { values });
		expect(await (await call("PUT", "/granular-permissions/attributes/batch/get", [userId])).json()).toEqual({ values });
		expect(await (await call("POST", compare, { policy, userId })).json()).toBe(allowed);
		expect(await (await call("POST", evaluate)).json()).toBe(allowed);
		expect(await (await call("POST", single, [])).json()).toBe(allowed);
		expect(await (await call("POST", batch, [[], []])).json()).toEqual([allowed, allowed]);
	}
	await attach({ condition: { type: "true", true: {} } });
	expect(await latest()).not.toBe(version);
	expect(await (await call("POST", evaluate)).json()).toBe(false);
	await call("POST", `/granular-permissions/resources/${rid}/clear`, undefined, 204);
	await call("POST", evaluate, undefined, 404);
});
