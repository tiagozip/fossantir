import { beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const functionPath = "/functions/ri.function-registry.main.function.sum-order-amounts/versions/1.1.0/executeAsync";
let alice: CurrentUser;
let bob: CurrentUser;
let admin: CurrentUser;

const userOf = async (name: string, isAdmin = false): Promise<CurrentUser> => {
	const { id, username } = await createUser({ username: `${name}-${suffix}`, isAdmin });
	return { id, username, displayName: username, email: "", isAdmin };
};

const call = async (user: CurrentUser, path: string, data: unknown) => {
	const url = new URL(`http://localhost/function-executor/api${path}`);
	const req = new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data) });
	return userContext.run(user, async () => (await dispatch(req, url, url.pathname)) ?? new Response("{}", { status: 599 }));
};

beforeAll(async () => {
	await loadServices();
	[alice, bob, admin] = await Promise.all([userOf("exec-alice"), userOf("exec-bob"), userOf("exec-admin", true)]);
});

test("only the caller who started an execution, or an administrator, can poll it", async () => {
	const { executionId } = await (await call(alice, functionPath, { parameters: { amounts: [3, 4] } })).json();
	for (const path of ["/executeAsync/result", "/v2/executeAsync/result"])
		expect((await call(bob, path, { executionId })).status).toBe(404);
	const own = await (await call(alice, "/v2/executeAsync/result", { executionId })).json();
	expect(own.result.succeeded.result.returnValue).toBe(7);
	expect((await call(admin, "/executeAsync/result", { executionId })).status).toBe(200);
});

test("another user cannot cancel an execution or report its result", async () => {
	const accepted = await (await call(alice, `/v2${functionPath}`, { parameters: { amounts: [5, 6] } })).json();
	const { executionId } = accepted.accepted;
	for (const path of ["/executeAsync/cancel", "/v2/executeAsync/cancel"])
		expect((await call(bob, path, { executionId })).status).toBe(404);
	const forged = await call(bob, "/executeAsync/completion", { executionId, executionResult: { type: "success", success: { returnValue: 999 } } });
	expect(forged.status).toBe(404);
	const result = await (await call(alice, "/v2/executeAsync/result", { executionId })).json();
	expect(result.status).toBe("SUCCEEDED");
	expect(result.result.succeeded.result.returnValue).toBe(11);
	const second = await (await call(alice, functionPath, { parameters: { amounts: [1] } })).json();
	expect((await (await call(alice, "/executeAsync/cancel", { executionId: second.executionId })).json()).cancelled).toBe(true);
});
