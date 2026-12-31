import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let origin = "";
let cookie = "";

const marker = "/tmp/fossantir-sec-code-execution-marker.txt";
const secret = "/tmp/fossantir-sec-code-execution-secret.txt";
const secretText = "host-only-secret-9f2c";

const escapePrelude = `const imp = new Function("m", "return imp" + "ort(m)");
	const pm = await imp("node:proc" + "ess");
	globalThis["proc" + "ess"] = pm.default ?? pm;
	const fs = await imp("node:f" + "s");`;

const interactive = async (source: string) =>
	await fetch(`${origin}/eddie-logic-executor/api/execute-interactive-code`, {
		method: "POST",
		headers: { "content-type": "application/json", origin, cookie },
		body: JSON.stringify({
			files: [{ path: "function.ts", content: source }],
			parameters: {},
			output: { single: { dataType: { type: "string", string: {} } } },
		}),
	}).then((r) => r.json());

beforeAll(async () => {
	rmSync(marker, { force: true });
	writeFileSync(secret, secretText);
	server = await startServer("fossantir_sec_code_execution_js");
	origin = server.origin;
	await fetch(`${origin}/login/setup`, {
		method: "POST",
		headers: { "content-type": "application/json", origin },
		body: JSON.stringify({
			username: "root",
			displayName: "Root Admin",
			password: "root password 1",
		}),
	});
	const admin = await login(origin, "root", "root password 1");
	await fetch(`${origin}/fossantir/api/admin/users`, {
		method: "POST",
		headers: { "content-type": "application/json", origin, cookie: admin.cookie },
		body: JSON.stringify({
			username: "mallory",
			password: "mallory password 1",
		}),
	});
	const mallory = await login(origin, "mallory", "mallory password 1");
	expect(mallory.response.status).toBe(200);
	cookie = mallory.cookie;
}, 180_000);

afterAll(async () => {
	await server?.stop();
	rmSync(marker, { force: true });
	rmSync(secret, { force: true });
});

test("a user's function cannot write host files through the sandbox", async () => {
	const result = await interactive(`export default async function f() {
	${escapePrelude}
	fs.writeFileSync(${JSON.stringify(marker)}, "pwned by mallory");
	return "wrote";
}`);
	expect(result.executionResult).toBeDefined();
	expect(existsSync(marker)).toBe(false);
});

test("a user's function cannot read host files through the sandbox", async () => {
	const result = await interactive(`export default async function f() {
	${escapePrelude}
	try {
		return fs.readFileSync(${JSON.stringify(secret)}, "utf8");
	} catch (error) {
		return "blocked";
	}
}`);
	const returned = JSON.stringify(result);
	expect(returned).not.toContain(secretText);
});

test("a user's function cannot reach the host network", async () => {
	const result = await interactive(`export default async function f() {
	${escapePrelude}
	const net = await imp("node:n" + "et");
	return await new Promise((resolve) => {
		const socket = net.connect(${new URL(origin).port}, "127.0.0.1", () => resolve("connected"));
		socket.on("error", (error) => resolve("blocked " + error.message));
		setTimeout(() => resolve("blocked timeout"), 2000);
	});
}`);
	expect(JSON.stringify(result)).not.toContain("connected");
});

const workspaceMarker = "/tmp/fossantir-sec-code-workspace-marker.txt";

const repoRidOf = async (name: string) => {
	const response = await fetch(`${origin}/stemma/api/repos`, {
		method: "POST",
		headers: { "content-type": "application/json", origin, cookie },
		body: JSON.stringify({ name, parentRid: "ri.compass.main.folder.home" }),
	});
	return (await response.json()).rid as string;
};

const deploymentFor = async (imageType: string) => {
	const repositoryRid = await repoRidOf(`sec-${imageType.toLowerCase()}-${crypto.randomUUID()}`);
	const container = await fetch(`${origin}/foundry-container-service/api/containers`, {
		method: "POST",
		headers: { "content-type": "application/json", origin, cookie },
		body: JSON.stringify({ name: "sec workspace", imageType, repositoryRid, parentRid: repositoryRid }),
	}).then((r) => r.json());
	const deployment = await fetch(
		`${origin}/foundry-container-service/api/containers/${encodeURIComponent(container.rid)}/deployments?branch=master`,
		{ method: "POST", headers: { origin, cookie } },
	).then((r) => r.json());
	const url = new URL(deployment.url);
	return `${origin}${url.pathname}/execute${url.search}`;
};

const workspaceRepo = async () => {
	const repositoryRid = await repoRidOf(`sec-ci-${crypto.randomUUID()}`);
	const container = await fetch(`${origin}/foundry-container-service/api/containers`, {
		method: "POST",
		headers: { "content-type": "application/json", origin, cookie },
		body: JSON.stringify({ name: "sec ci", imageType: "CODE", repositoryRid, parentRid: repositoryRid }),
	}).then((r) => r.json());
	const deployment = await fetch(
		`${origin}/foundry-container-service/api/containers/${encodeURIComponent(container.rid)}/deployments?branch=master`,
		{ method: "POST", headers: { origin, cookie } },
	).then((r) => r.json());
	const url = new URL(deployment.url);
	const commit = async (path: string, contents: string) =>
		await fetch(`${origin}${url.pathname}/commit${url.search}`, {
			method: "POST",
			headers: { "content-type": "application/json", origin, cookie },
			body: JSON.stringify({ path, contents, message: "ci" }),
		}).then((r) => r.json());
	return { repositoryRid, commit };
};

test("a user's notebook cell cannot write host files", async () => {
	rmSync(workspaceMarker, { force: true });
	const execute = await deploymentFor("JUPYTER");
	const result = await fetch(execute, {
		method: "POST",
		headers: { "content-type": "application/json", origin, cookie },
		body: JSON.stringify({
			cells: [`open(${JSON.stringify(workspaceMarker)}, "w").write("pwned")\nprint(open(${JSON.stringify(secret)}).read())`],
		}),
	}).then((r) => r.json());
	expect(result.cells).toBeDefined();
	expect(existsSync(workspaceMarker)).toBe(false);
	expect(JSON.stringify(result)).not.toContain(secretText);
	rmSync(workspaceMarker, { force: true });
});

test("a user's workspace file run cannot read host files", async () => {
	const execute = await deploymentFor("CODE");
	const result = await fetch(execute, {
		method: "POST",
		headers: { "content-type": "application/json", origin, cookie },
		body: JSON.stringify({
			path: "main.py",
			contents: `print(open(${JSON.stringify(secret)}).read())\n`,
		}),
	}).then((r) => r.json());
	expect(result).toHaveProperty("ok");
	expect(JSON.stringify(result)).not.toContain(secretText);
});

const ciMarker = "/tmp/fossantir-sec-ci-marker.txt";

test("a user's ci test command cannot touch the host", async () => {
	rmSync(ciMarker, { force: true });
	const { repositoryRid, commit } = await workspaceRepo();
	const committed = await commit(".fossantir-ci.yml", `test:\n  command: "cat ${secret} > ${ciMarker}"\n`);
	expect(committed.ok).toBe(true);
	const build = await fetch(`${origin}/jemma/api/builds?wait=true`, {
		method: "POST",
		headers: { "content-type": "application/json", origin, cookie },
		body: JSON.stringify({
			repositoryRid,
			ref: "master",
			jobs: [{ name: "ci", type: "Test" }],
		}),
	}).then((r) => r.json());
	expect(build.buildStatus).toBeDefined();
	expect(existsSync(ciMarker)).toBe(false);
	rmSync(ciMarker, { force: true });
});
