import { afterAll, beforeAll, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { pg } from "../db";
import { currentUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

const home = process.env.FOSSANTIR_TEST_FLINK_HOME ?? join(homedir(), ".cache/fossantir/runtimes/flink-1.20.3");
const jar = join(home, "examples/streaming/WordCount.jar");
const available = existsSync(jar) && Boolean(Bun.which("java"));
const live = available ? test : test.skip;
const prefix = "/fossantir/api/flink/clusters";
const children: ReturnType<typeof Bun.spawn>[] = [];
let dir = "";
let endpoint = "";

const until = async <T>(read: () => Promise<T | undefined>, label: string) => {
	for (let i = 0; i < 160; i++) {
		const value = await read();
		if (value !== undefined) return value;
		await Bun.sleep(200);
	}
	throw new Error(`timed out waiting for ${label}`);
};

const port = () => {
	const socket = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
	const value = socket.port;
	socket.stop(true);
	return value;
};

beforeAll(async () => {
	await loadServices();
	if (!available) return;
	dir = mkdtempSync(join(tmpdir(), "fossantir-flink-"));
	const conf = join(dir, "conf");
	const rest = port();
	endpoint = `http://127.0.0.1:${rest}`;
	cpSync(join(home, "conf"), conf, { recursive: true });
	const defaults = Bun.YAML.parse(await Bun.file(join(conf, "config.yaml")).text()) as { env: { java: { opts: { all: string } } } };
	writeFileSync(join(conf, "config.yaml"), [
		"jobmanager.rpc.address: 127.0.0.1", `jobmanager.rpc.port: ${port()}`, "jobmanager.bind-host: 127.0.0.1",
		"rest.address: 127.0.0.1", "rest.bind-address: 127.0.0.1", `rest.port: ${rest}`,
		"taskmanager.bind-host: 127.0.0.1", "taskmanager.host: 127.0.0.1", "taskmanager.numberOfTaskSlots: 2",
		"parallelism.default: 1", "jobmanager.memory.process.size: 768m", "taskmanager.memory.process.size: 1024m",
		`io.tmp.dirs: ${join(dir, "temp")}`, `web.tmpdir: ${join(dir, "web")}`,
		`env.java.opts.all: ${defaults.env.java.opts.all} -XX:ActiveProcessorCount=2`,
	].join("\n"));
	for (const component of ["jobmanager", "taskmanager"]) {
		children.push(Bun.spawn([join(home, "bin", `${component}.sh`), "start-foreground"], {
			env: { ...process.env, FLINK_CONF_DIR: conf, FLINK_LOG_DIR: dir, FLINK_PID_DIR: dir },
			stdout: Bun.file(join(dir, `${component}.log`)), stderr: Bun.file(join(dir, `${component}.err`)),
		}));
	}
	await until(async () => {
		const failed = children.find((child) => child.exitCode !== null);
		if (failed) throw new Error(`Flink exited with ${failed.exitCode}: ${await Bun.file(join(dir, "jobmanager.err")).text()} ${await Bun.file(join(dir, "taskmanager.err")).text()}`);
		const response = await fetch(`${endpoint}/overview`, { signal: AbortSignal.timeout(1500) }).catch(() => null);
		if (response?.ok && (await response.json()).taskmanagers === 1) return true;
	}, "Flink task manager");
}, 180_000);

afterAll(async () => {
	for (const child of children) child.kill();
	await Promise.all(children.map((child) => child.exited));
	if (dir) rmSync(dir, { recursive: true, force: true });
});

const request = async (method: string, path: string, body?: unknown) => {
	const init: RequestInit = { method };
	if (body instanceof FormData) init.body = body;
	else if (body !== undefined) {
		init.headers = { "content-type": "application/json" };
		init.body = JSON.stringify(body);
	}
	const url = new URL(`http://localhost${prefix}${path}`);
	const response = await dispatch(new Request(url, init), url, url.pathname);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return { status: response.status, value: await response.json() };
};

live("runs a streaming jar, creates a savepoint and cancels the real flink job", async () => {
	const registered = await request("POST", "", { name: "private streaming cluster", endpoint });
	expect(registered.status).toBe(201);
	const path = `/${registered.value.rid}`;
	const cluster = await request("GET", path);
	expect(cluster.value.overview.taskmanagers).toBe(1);
	const form = new FormData();
	form.set("jarfile", Bun.file(jar), "WordCount.jar");
	const uploaded = await request("POST", `${path}/jars`, form);
	expect(uploaded.status).toBe(201);
	const input = join(dir, "input");
	mkdirSync(input);
	writeFileSync(join(input, "first.txt"), "fossantir rocks fossantir\n");
	const pipeline = { jarId: uploaded.value.jarId, programArgsList: ["--input", input, "--discovery-interval", "200 ms", "--execution-mode", "STREAMING"] };
	const submitted = await request("POST", `${path}/jobs`, pipeline);
	if (submitted.status !== 201) throw new Error(JSON.stringify(submitted));
	const id = submitted.value.jobId;
	const job = `${path}/jobs/${id}`;
	await until(async () => {
		const details = (await request("GET", job)).value;
		if (["FAILED", "CANCELED", "FINISHED"].includes(details.state)) throw new Error(JSON.stringify(details));
		if (details.state === "RUNNING") return true;
	}, "running job");
	const taskOutput = () => Bun.file(join(dir, "taskmanager.log")).text();
	await until(async () => (await taskOutput()).includes("(fossantir,2)") || undefined, "first word count");
	writeFileSync(join(input, "second.txt"), "fossantir\n");
	await until(async () => (await taskOutput()).includes("(fossantir,3)") || undefined, "incremental word count");
	const savepoint = await request("POST", `${job}/savepoints`, { targetDirectory: `file://${join(dir, "savepoints")}` });
	expect(savepoint.status).toBe(202);
	const operation = await until(async () => {
		const result = (await request("GET", `${job}/savepoints/${savepoint.value["request-id"]}`)).value;
		if (result.status?.id === "COMPLETED") return result.operation;
	}, "completed savepoint");
	expect(operation.location).toContain("savepoint-");
	expect((await request("GET", `${path}/jobs`)).value.values).toContainEqual(expect.objectContaining({ jobId: id, state: "RUNNING" }));
	expect((await request("POST", `${job}/cancel`)).status).toBe(202);
	await until(async () => (await request("GET", job)).value.state === "CANCELED" || undefined, "cancelled job");
	const persisted = await pg`select value from kv where namespace = 'flink:jobs' and key = ${`${registered.value.rid}:${id}`}`;
	expect(persisted[0]?.value).toMatchObject({ jobId: id, state: "CANCELED" });
	const restored = await request("POST", `${path}/jobs`, { ...pipeline, savepointPath: operation.location });
	expect(restored.status).toBe(201);
	expect(restored.value.jobId).not.toBe(id);
	writeFileSync(join(input, "third.txt"), "fossantir\n");
	await until(async () => (await taskOutput()).includes("(fossantir,4)") || undefined, "restored word count");
	expect((await request("POST", `${path}/jobs/${restored.value.jobId}/cancel`)).status).toBe(202);
});

test("only admins can register clusters or submit artifacts", async () => {
	await userContext.run({ ...currentUser(), isAdmin: false }, async () => {
		expect((await request("POST", "", { name: "forbidden", endpoint: "http://localhost" })).status).toBe(403);
		expect((await request("POST", "/unknown/jars", new FormData())).status).toBe(403);
	});
});
