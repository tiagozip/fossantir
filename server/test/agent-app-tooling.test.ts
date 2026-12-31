import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { login, startServer } from "./auth-server";

const root = join(import.meta.dir, "../..");
const scratch = mkdtempSync(join(tmpdir(), "fossantir-apps-"));
let server: Awaited<ReturnType<typeof startServer>>;
let token = "";

beforeAll(async () => {
	server = await startServer("fossantir_test_agent_app_tooling", {
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "agent-tooling-pass",
		FOSSANTIR_VERTEX_DB: join(scratch, "vertex.db"),
	});
	token = (await login(server.origin, "admin", "agent-tooling-pass")).jwt;
}, 180_000);

afterAll(async () => {
	await server?.stop();
	rmSync(scratch, { recursive: true, force: true });
});

const create = (dir: string, template: string) =>
	Bun.spawnSync(
		["bun", "scripts/apps/create.ts", dir, "--template", template, "--url", server.origin],
		{ cwd: root },
	);

const mcpSession = () => {
	const proc = Bun.spawn(["bun", "scripts/apps/mcp.ts"], {
		cwd: root,
		env: { ...process.env, FOSSANTIR_URL: server.origin, FOSSANTIR_TOKEN: token },
		stdin: "pipe",
		stdout: "pipe",
	});
	const reader = proc.stdout.getReader();
	let buffer = "";
	let id = 0;
	const next = async (): Promise<any> => {
		while (!buffer.includes("\n")) {
			const { value, done } = await reader.read();
			if (done) throw new Error("mcp server exited");
			buffer += new TextDecoder().decode(value);
		}
		const line = buffer.slice(0, buffer.indexOf("\n"));
		buffer = buffer.slice(buffer.indexOf("\n") + 1);
		return JSON.parse(line);
	};
	const rpc = async (method: string, params: unknown = {}) => {
		id += 1;
		proc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
		proc.stdin.flush();
		return next();
	};
	const tool = async (name: string, args: unknown) => {
		const reply = await rpc("tools/call", { name, arguments: args });
		return { error: reply.result.isError === true, value: reply.result.content[0].text };
	};
	return { rpc, tool, close: () => proc.kill() };
};

test("create writes the plain js and the vite react templates", () => {
	const js = join(scratch, "fleet-board");
	expect(create(js, "js").exitCode).toBe(0);
	for (const file of ["index.html", "app.js", "client.js", "style.css", "README.md"])
		expect(existsSync(join(js, file))).toBe(true);
	expect(readFileSync(join(js, "client.js"), "utf8")).toContain("/api/v2/ontologies/fossantir");
	const react = join(scratch, "react-board");
	expect(create(react, "react").exitCode).toBe(0);
	const pkg = JSON.parse(readFileSync(join(react, "package.json"), "utf8"));
	expect(pkg.scripts.build).toBe("vite build");
	expect(readFileSync(join(react, "src/App.jsx"), "utf8")).toContain('client.objects("flights")');
	expect(create(react, "react").exitCode).toBe(1);
});

test("mcp server answers ontology search, schema, objects, queries, actions and deploys an app", async () => {
	const mcp = mcpSession();
	try {
		const init = await mcp.rpc("initialize", { protocolVersion: "2025-03-26" });
		expect(init.result.serverInfo.name).toBe("fossantir-apps");
		const list = await mcp.rpc("tools/list");
		expect(list.result.tools.map((t: any) => t.name)).toContain("deploy_app");

		const found = JSON.parse((await mcp.tool("search_ontology", { query: "flight" })).value);
		expect(found.objectTypes.map((x: any) => x.apiName)).toContain("flights");
		expect(found.actionTypes.map((x: any) => x.apiName)).toContain("create-flights");

		const schema = JSON.parse((await mcp.tool("get_object_type", { objectType: "flights" })).value);
		expect(schema.objectType.primaryKey).toBe("flight_id");

		const objects = JSON.parse((await mcp.tool("search_objects", { objectType: "flights", pageSize: 2 })).value);
		expect(objects.data.length).toBeGreaterThan(0);

		const sum = JSON.parse(
			(await mcp.tool("execute_query", { query: "sumOrderAmounts", parameters: { amounts: [1, 2.5] } })).value,
		);
		expect(sum.value).toBe(3.5);

		const checked = await mcp.tool("apply_action", {
			action: "create-flights",
			parameters: { flight_id: "990001", origin: "OPO" },
			validateOnly: true,
		});
		expect(JSON.parse(checked.value).result).toBe("VALID");
		const applied = JSON.parse(
			(await mcp.tool("apply_action", { action: "create-flights", parameters: { flight_id: "990001", origin: "OPO" } }))
				.value,
		);
		expect(applied.edits.addedObjectCount).toBe(1);

		const missing = await mcp.tool("get_object_type", { objectType: "nope" });
		expect(missing.error).toBe(true);

		const deployed = JSON.parse(
			(await mcp.tool("deploy_app", { name: "fleet-board", dir: join(scratch, "fleet-board") })).value,
		);
		expect(deployed.name).toBe("fleet-board");
		const page = await fetch(deployed.url, { headers: { authorization: `Bearer ${token}` } });
		expect(page.headers.get("content-type")).toContain("text/html");
		expect(await page.text()).toContain('src="app.js"');
		const script = await fetch(`${deployed.url}client.js`, { headers: { authorization: `Bearer ${token}` } });
		expect(script.headers.get("content-type")).toContain("javascript");
		const apps = JSON.parse((await mcp.tool("list_apps", {})).value);
		expect(apps.data.map((a: any) => a.name)).toContain("fleet-board");
		const bad = await mcp.tool("deploy_app", { name: "Bad Name", dir: join(scratch, "fleet-board") });
		expect(bad.error).toBe(true);
	} finally {
		mcp.close();
	}
}, 60_000);
