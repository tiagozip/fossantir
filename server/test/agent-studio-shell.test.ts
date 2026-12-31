import { afterAll, beforeAll, expect, test } from "bun:test";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let cookie = "";

beforeAll(async () => {
	server = await startServer("fossantir_test_agentstudio", {
		FOSSANTIR_ADMIN_USERNAME: "root",
		FOSSANTIR_ADMIN_PASSWORD: "root password 1",
	});
	cookie = (await login(server.origin, "root", "root password 1")).cookie;
}, 240_000);

afterAll(async () => {
	await server?.stop();
});

const bulk = async (requests: unknown[]) => {
	const response = await fetch(`${server.origin}/graphql-gateway/api/bulk`, {
		method: "POST",
		headers: { "content-type": "application/json", cookie },
		body: JSON.stringify({ operations: {}, requests }),
	});
	return (await response.text())
		.trim()
		.split("\n\n")
		.map((line) => JSON.parse(line.slice(5)));
};

test("the agent studio shell is served and the bare path redirects to the slash form", async () => {
	const bare = await fetch(
		`${server.origin}/workspace/agent-studio-app?a=1`,
		{ redirect: "manual", headers: { cookie } },
	);
	expect(bare.status).toBe(302);
	expect(bare.headers.get("location")).toBe(
		`${server.origin}/workspace/agent-studio-app/?a=1`,
	);
	const shell = await fetch(`${server.origin}/workspace/agent-studio-app/`, {
		headers: { cookie },
	});
	expect(shell.status).toBe(200);
	const html = await shell.text();
	expect(html).toContain("agent-studio-app");
	expect(html).not.toContain("Permission denied");
});

test("CanUseAipAgents answers languageModelsV3 and the splash tables return pages", async () => {
	const results = await bulk([
		{
			hash: "6c4f8126dc22c916bd7af281b103406818e30b4b7f6270adb3330b63feba238d",
			name: "CanUseAipAgents",
			variables: { resourceRid: "ri.a.b.c.d", pageSize: 1, skipResource: true },
		},
		...["SplashCreatedByMeTableQuery", "SplashAllTableQuery"].map((name) => ({
			hash: "ad916dbe824061d5e5a86c8a48c7a0518cf62bb5d3d82388e7940217494866fe",
			name,
			variables: { resourceTypes: ["AIP_AGENT"], userId: "u", maxItems: 30, filterValue: "" },
		})),
	]);
	expect(results[0].data.languageModelsV3.values).toBeArray();
	expect(results[0].data.me.isAipEnabled).toBe(true);
	expect(results[1].data.createdByMe.results).toBeArray();
	expect(results[2].data.searchResourcesV2.results).toBeArray();
});

test("agent studio persisted queries resolve against stored agents, retention and handoff overview", async () => {
	const created = await (
		await fetch(`${server.origin}/aip-agents/api/agents/create/v2`, {
			method: "POST",
			headers: { "content-type": "application/json", cookie },
			body: JSON.stringify({ compassName: "Gateway Agent" }),
		})
	).json();
	const agentRid = created.agentRid as string;
	const hashes = JSON.parse(
		await Bun.file("server/data/agent-studio-queries.json").text(),
	) as Record<string, string>;
	const find = (name: string) => {
		const key = Object.keys(hashes).find((k) => k.endsWith(`:${name}`));
		if (!key) throw new Error(`missing ${name}`);
		return { hash: key.split(":")[0], name };
	};
	const results = await bulk([
		{ ...find("AgentDetailsQuery"), variables: { agentRid } },
		{ ...find("GetSessionTimeToLiveConfigs"), variables: { agentRid } },
		{
			...find("UpdateSessionTimeToLiveConfig"),
			variables: {
				agentRid,
				majorVersion: 0,
				minorVersion: 1,
				sessionTimeToLiveConfig: "INDEFINITE",
			},
		},
		{
			hash: "65db1d53aa85d2c6f815e398cd40dde1e5c34fae80a846ca062aa59df45d2559",
			name: "HandoffOverviewQuery",
			variables: { sessionRid: "ri.aip-agents.main.session.none", handoffId: "h1" },
		},
	]);
	expect(results[0].data.aipAgent.metadata.name).toBe("Gateway Agent");
	expect(results[1].data.aipAgent.sessionTimeToLiveConfigs).toBeDefined();
	expect(results[2].errors).toBeUndefined();
	expect(results[3].errors).toBeUndefined();
	expect(results[3].data.aipAgentHandoffOverviewV2.handoffSequence).toEqual([]);
});
