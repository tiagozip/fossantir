import { expect, test } from "bun:test";
import { pg } from "../db";
import { createOidcProvider, deleteProvider, getProvider } from "../lib/accounts";
import { fallbackUser, userContext } from "../lib/current-user";
import { loadServices, dispatch } from "../router";

const base = "/control-panel/api";
const call = async (method: string, path: string, value?: unknown) => {
	const url = new URL(`http://localhost${base}${path}`);
	const response = await dispatch(
		new Request(url, { method, ...(value === undefined ? {} : { body: JSON.stringify(value), headers: { "content-type": "application/json" } }) }),
		url,
		url.pathname,
	);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

test("test logins persist under a provider and realm, update, and delete", async () => {
	await loadServices();
	const provider = await getProvider("password");
	expect(provider).toBeDefined();
	const rid = "ri.multipass..authentication-provider.password";
	const denied = await userContext.run({ ...fallbackUser, isAdmin: false }, () => call("GET", `/test-login/provider/${rid}`));
	expect(denied.status).toBe(403);
	const created = await call("POST", `/test-login/provider/${rid}`, { name: "integration login" });
	expect(created.status).toBe(200);
	const { testId } = await created.json();
	expect(testId).toBeString();
	const path = `/test-login/provider/${rid}/test/${testId}`;
	const first = await (await call("GET", path)).json();
	expect(first.name).toBe("integration login");
	expect(await (await call("GET", `/test-login/test/${testId}/function-configuration`)).json()).toBeNull();
	expect(first.createdAt.time).toBeString();
	const list = await (await call("GET", `/test-login/provider/${rid}`)).json();
	expect(list[testId].name).toBe("integration login");
	const otherProvider = await createOidcProvider("isolated tests", {
		functionUserManagerConfiguration: { mode: "provider-preview" },
	} as Parameters<typeof createOidcProvider>[1], false);
	const otherRid = `ri.multipass..authentication-provider.${otherProvider.id}`;
	expect(await (await call("GET", `/test-login/provider/${otherRid}`)).json()).toEqual({});
	expect((await call("GET", `/test-login/provider/${otherRid}/test/${testId}`)).status).toBe(404);
	expect((await call("DELETE", `/test-login/provider/${otherRid}/test/${testId}`)).status).toBe(404);
	expect((await call("GET", `/test-login/realm/other/test/${testId}`)).status).toBe(404);
	expect((await call("POST", `/test-login/provider/${rid}`, { name: " " })).status).toBe(400);
	const otherCreated = await call("POST", `/test-login/provider/${otherRid}`, { name: "remove with provider" });
	const otherTestId = (await otherCreated.json()).testId;
	expect(await (await call("GET", `/test-login/test/${otherTestId}/function-configuration`)).json()).toEqual({ mode: "provider-preview" });
	expect((await call("PUT", `/test-login/test/${otherTestId}`, { functionUserManagerConfiguration: { mode: "test-preview" } })).status).toBe(204);
	expect(await (await call("GET", `/test-login/test/${otherTestId}/function-configuration`)).json()).toEqual({ mode: "test-preview" });
	expect((await call("GET", `/test-login/provider/${otherRid}`)).status).toBe(200);
	await deleteProvider(otherProvider.id);
	expect(await pg`select test_id from test_logins where test_id = ${otherTestId}`).toHaveLength(0);
	expect((await call("GET", `/test-login/realm/fossantir/test/${otherTestId}`)).status).toBe(404);
	const updated = await call("PUT", `/test-login/test/${testId}`, {
		name: "updated login",
		attributes: { team: ["alpha"] },
		functionUserManagerConfiguration: { mode: "preview" },
	});
	expect(updated.status).toBe(204);
	const [stored] = await pg`select value from test_logins where test_id = ${testId}`;
	expect(stored.value.name).toBe("updated login");
	expect(stored.value.functionUserManagerConfiguration).toEqual({ mode: "preview" });
	expect((await (await call("GET", path)).json()).attributes.team).toEqual(["alpha"]);
	expect((await (await call("GET", `/test-login/realm/fossantir/test/${testId}`)).json()).name).toBe("updated login");
	expect(await (await call("GET", `/test-login/test/${testId}/function-configuration`)).json()).toEqual({ mode: "preview" });
	expect((await call("PUT", `/test-login/test/${testId}`, { attributes: { team: ["beta"] } })).status).toBe(204);
	const patched = await (await call("GET", path)).json();
	expect(patched.name).toBe("updated login");
	expect(patched.attributes.team).toEqual(["beta"]);
	expect(await (await call("GET", `/test-login/test/${testId}/function-configuration`)).json()).toEqual({ mode: "preview" });
	expect((await call("DELETE", path)).status).toBe(204);
	expect((await call("GET", path)).status).toBe(404);
	expect(await pg`select test_id from test_logins where test_id = ${testId}`).toHaveLength(0);
	expect((await (await call("GET", `/test-login/provider/${rid}`)).json())[testId]).toBeUndefined();
});
