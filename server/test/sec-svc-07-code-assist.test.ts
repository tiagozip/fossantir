import { beforeAll, expect, test } from "bun:test";
import { commitToBranch } from "../lib/code-repo";
import { fallbackUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";
import { codeAssistSocketData } from "../services/code-assist-proxy";

beforeAll(loadServices);

const call = async (method: string, path: string, input?: unknown) => {
	const url = new URL(`http://localhost/code-assist-proxy/api${path}`);
	const response = await dispatch(
		new Request(url, {
			method,
			headers: { "content-type": "application/json" },
			body: input === undefined ? undefined : JSON.stringify(input),
		}),
		url,
		url.pathname,
	);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

const owner = { ...fallbackUser, id: `assist-owner-${crypto.randomUUID()}`, isAdmin: false, roles: [] };
const intruder = { ...owner, id: `assist-intruder-${crypto.randomUUID()}` };

test("code assist workspaces stay with the user who opened them", async () => {
	const repositoryRid = `ri.stemma.main.repository.${crypto.randomUUID()}`;
	await commitToBranch(repositoryRid, "master", "seed", new Map([["secret.py", "def hidden_api_key():\n    return 1\n"]]));
	const workspace = await userContext.run(owner, async () =>
		(await call("POST", "/workspaces", { repositoryRid, reuseExisting: false })).json(),
	);
	const messages = `/workspaces/${workspace.workspaceRid}/endpoints/python/messages?endpointInstanceId=probe`;
	await userContext.run(intruder, async () => {
		expect((await call("GET", `/workspaces/${workspace.workspaceRid}`)).status).toBe(404);
		expect((await call("POST", `/workspaces/${workspace.workspaceRid}/refresh-token`)).status).toBe(404);
		expect((await call("POST", messages, [{ jsonrpc: "2.0", id: 1, method: "workspace/symbol", params: { query: "hidden" } }])).status).toBe(404);
		const reused = await (await call("POST", "/workspaces", { repositoryRid, reuseExisting: true })).json();
		expect(reused.workspaceRid).not.toBe(workspace.workspaceRid);
		expect(reused.workspaceSecret).not.toBe(workspace.workspaceSecret);
		expect((await call("DELETE", "/workspaces", { workspaceRid: workspace.workspaceRid })).status).toBe(204);
	});
	const closed: number[] = [];
	const socket = userContext.run(intruder, () =>
		codeAssistSocketData(new URL(`http://localhost/code-assist-proxy/ws/api/workspaces/${workspace.workspaceRid}/endpoints/python?endpointInstanceId=x`)),
	);
	socket.open({ close: (code: number) => closed.push(code) } as never);
	expect(closed).toEqual([4002]);
	await userContext.run(owner, async () => {
		const own = await (await call("GET", `/workspaces/${workspace.workspaceRid}`)).json();
		expect(own.workspaceSecret).toBe(workspace.workspaceSecret);
		expect((await call("POST", messages, [{ jsonrpc: "2.0", id: 1, method: "workspace/symbol", params: { query: "hidden" } }])).status).toBe(204);
		const replies = await (await call("GET", messages)).json();
		expect(replies[0].result[0].name).toBe("hidden_api_key");
	});
});
