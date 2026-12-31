import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { org } from "../lib/store";
import { fallbackUser, userContext } from "../lib/current-user";
import service, { magritteAgentCreationAuth } from "../services/agent-creation-auth";

const call = async (method: string, path: string, value: unknown = {}) => {
	const url = new URL(path.startsWith("/ai-fde/") ? path : `/ai-fde/api${path}`, "http://localhost");
	const response = await service.handle({ req: new Request(url), url, path: url.pathname, method, body: async () => value });
	if (!response) throw new Error(`Unhandled ${path}`);
	return response;
};

test("organization auth switches persist and only administrators can change them", async () => {
	expect((await call("POST", "/agent-creation-auth/auth-against-coordinator-rid", org.rid)).status).toBe(200);
	expect(await (await call("GET", `/agent-creation-auth/auth-status/${org.rid}`)).json()).toEqual({ isChangingAuthAllowed: true, isCurrentlyUsingOldAuth: true });
	expect((await call("POST", "/agent-creation-auth/auth-against-organization-rid", org.rid)).status).toBe(200);
	expect((await (await call("GET", `/agent-creation-auth/auth-status/${org.rid}`)).json()).isCurrentlyUsingOldAuth).toBe(false);
	expect(await kvGet("agent-creation-auth", "organizations")).toEqual({ [org.rid]: false });
	const read = await userContext.run({ ...fallbackUser, isAdmin: false }, () => call("GET", `/agent-creation-auth/auth-status/${org.rid}`));
	expect((await read.json()).isChangingAuthAllowed).toBe(false);
	const denied = await userContext.run({ ...fallbackUser, isAdmin: false }, () => call("POST", "/agent-creation-auth/auth-against-coordinator-rid", org.rid));
	expect(denied.status).toBe(403);
	expect((await call("POST", "/agent-creation-auth/auth-against-coordinator-rid", "missing")).status).toBe(400);
	expect((await (await call("GET", `/agent-creation-auth/auth-status/${org.rid}`)).json()).isCurrentlyUsingOldAuth).toBe(false);
});

test("magritte coordinator base reads the same agent auth status", async () => {
	await call("POST", "/agent-creation-auth/auth-against-coordinator-rid", org.rid);
	const url = new URL(`http://localhost/magritte-coordinator/api/agent-creation-auth/auth-status/${org.rid}`);
	const response = await magritteAgentCreationAuth.handle({ req: new Request(url), url, path: url.pathname, method: "GET", body: async () => ({}) });
	expect((await response?.json()).isCurrentlyUsingOldAuth).toBe(true);
});
