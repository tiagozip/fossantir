import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dockerAvailable, processUsage } from "../lib/container-runtime";
import artifacts from "../services/artifacts";
import deployedApps from "../services/deployed-apps";
import interactiveModule from "../services/interactive-module";

const prefix = "/contour-backend-multiplexer/api";
const projectRid = "ri.compass.main.folder.proj-demo";
const hasPython = Bun.which("python3") !== null;
const hasDocker = dockerAvailable();
let jobServer: ReturnType<typeof Bun.serve>;

beforeAll(() => {
	process.env.FOSSANTIR_POD_TICK_MS = "100";
	process.env.FOSSANTIR_RESTART_BACKOFF_MS = "300";
	jobServer = Bun.serve({
		port: 0,
		hostname: "0.0.0.0",
		fetch: async (req) => {
			const url = new URL(req.url);
			const response = await interactiveModule.handle({
				req,
				url,
				path: url.pathname,
				method: req.method,
				body: async () => JSON.parse((await req.clone().text()) || "null"),
			});
			return response ?? new Response("not found", { status: 404 });
		},
	});
	process.env.FOSSANTIR_MODULE_ORIGIN = `http://127.0.0.1:${jobServer.port}`;
});

afterAll(() => {
	jobServer.stop(true);
	delete process.env.FOSSANTIR_CONTAINER_RUNTIME;
});

const rest = async (method: string, suffix: string, value: unknown = {}) => {
	const url = new URL(`http://localhost${prefix}${suffix}`);
	const response = await deployedApps.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => value,
	});
	if (!response) throw new Error(`unhandled ${method} ${suffix}`);
	return response;
};

const artifactsCall = async (method: string, suffix: string, value?: unknown, init: RequestInit = {}) => {
	const url = new URL(`http://localhost/artifacts/api${suffix}`);
	const req = new Request(url, {
		method,
		...init,
		body: init.body ?? (method === "GET" ? undefined : JSON.stringify(value)),
	});
	const response = await artifacts.handle({
		req,
		url,
		path: url.pathname,
		method,
		body: async () => value ?? {},
	});
	if (!response) throw new Error(`unhandled ${method} ${suffix}`);
	return response;
};

const pushImage = async (archive: Uint8Array) => {
	const name = `cm-runtime-repo-${crypto.randomUUID().slice(0, 8)}`;
	const { artifactsRepositoryRid: rid } = await (
		await artifactsCall("PUT", "/repositories", {
			name,
			parentCompassRid: projectRid,
			markings: [],
			classifications: [],
		})
	).json();
	const { token } = await (await artifactsCall("GET", `/repositories/${rid}/docker/token`)).json();
	const pushed = await artifactsCall("PUT", `/repositories/${rid}/contents/release/docker/demo/worker/1.0.0.tar`, undefined, {
		headers: { "x-artifacts-token": token },
		body: archive,
	});
	expect(pushed.status).toBe(200);
	return rid;
};

const pythonArchive = (files: Record<string, string>, entrypoint: string[]) => {
	const staging = mkdtempSync(join(tmpdir(), "fossantir-cm-runtime-"));
	const layer = join(staging, "layer");
	mkdirSync(join(layer, "app"), { recursive: true });
	for (const [file, source] of Object.entries(files)) writeFileSync(join(layer, "app", file), source);
	const bundle = join(staging, "bundle");
	mkdirSync(bundle, { recursive: true });
	Bun.spawnSync(["tar", "-cf", join(bundle, "layer.tar"), "-C", layer, "."]);
	writeFileSync(
		join(bundle, "config.json"),
		JSON.stringify({ config: { Entrypoint: entrypoint, Cmd: [], WorkingDir: "/app" } }),
	);
	writeFileSync(
		join(bundle, "manifest.json"),
		JSON.stringify([{ Config: "config.json", RepoTags: ["demo/worker:1.0.0"], Layers: ["layer.tar"] }]),
	);
	const archive = join(staging, "image.tar");
	Bun.spawnSync(["tar", "-cf", archive, "-C", bundle, "."]);
	const bytes = new Uint8Array(readFileSync(archive));
	rmSync(staging, { recursive: true, force: true });
	return bytes;
};

const worker = `import json, os, time, urllib.request
token = open(os.environ["MODULE_AUTH_TOKEN"]).read().strip()
headers = {"Module-Auth-Token": token, "content-type": "application/json"}
def post(url, value):
    urllib.request.urlopen(urllib.request.Request(url, data=json.dumps(value).encode(), headers=headers, method="POST"))
print("worker up", os.environ.get("MODE"), flush=True)
post(os.environ["POST_SCHEMA_URI"], [{"functionName": "add"}])
while True:
    response = urllib.request.urlopen(urllib.request.Request(os.environ["GET_JOB_URI"], headers=headers))
    if response.status == 204:
        time.sleep(0.05)
        continue
    job = json.loads(response.read())["computeModuleJobV1"]
    print("job", job["queryType"], flush=True)
    query = job["query"]
    post(os.environ["POST_RESULT_URI"] + "/" + job["jobId"], {"sum": query["a"] + query["b"]})
`;

const configure = async (
	rid: string,
	repositoryRid: string,
	commands: string[] = [],
	args: string[] = [],
	extra: { additionalConfig?: Record<string, unknown>; scalingConfig?: Record<string, unknown> } = {},
) => {
	const response = await rest("PUT", `/deployed-apps/${rid}`, {
		...(extra.scalingConfig
			? { runtimeParameters: { type: "runtimeParamsV1", runtimeParamsV1: { scalingConfig: extra.scalingConfig } } }
			: {}),
		computationParameters: {
			type: "computationParamsV1",
			computationParamsV1: {
				authMode: "NONE",
				foundryContainerizedApplication: {
					volumes: [],
					containers: [
						{
							name: "main",
							image: {
								name: "demo/worker",
								tagOrDigest: { type: "tag", tag: "1.0.0" },
								imagePullMetadata: {
									type: "foundryArtifacts",
									foundryArtifacts: { artifactsRepoRid: repositoryRid },
								},
							},
							additionalConfig: {
								environmentVariables: [{ name: "MODE", value: "runtime" }],
								volumeMounts: [],
								commands,
								arguments: args,
								resources: [],
								...extra.additionalConfig,
							},
						},
					],
				},
			},
		},
	});
	expect(response.status).toBe(204);
};

const create = async (name: string) =>
	(
		await (
			await rest("POST", "/deployed-apps", {
				parentFolderRid: projectRid,
				displayName: `${name} ${crypto.randomUUID().slice(0, 6)}`,
				telemetrySessionTags: [],
			})
		).json()
	).deployedAppRid as string;

const diagnostics = async (rid: string) =>
	await (await rest("GET", `/deployed-apps/${rid}/master/all/diagnostics`)).json();

const until = async <T>(read: () => Promise<T>, want: (value: T) => boolean, attempts = 300) => {
	for (let attempt = 0; attempt < attempts; attempt++) {
		const value = await read();
		if (want(value)) return value;
		await Bun.sleep(100);
	}
	throw new Error(`never reached the wanted state: ${JSON.stringify(await read()).slice(0, 2000)}`);
};

const execute = async (rid: string, query: unknown) =>
	await rest("POST", "/module-group-multiplexer/deployed-apps/jobs/execute", {
		deployedAppRid: rid,
		queryType: "add",
		query,
		timeoutMillis: 20000,
	});

const runStatus = async (rid: string) =>
	(await (await rest("GET", `/deployed-apps/${rid}/deployed-app-run-status`)).json()).status as string;

test.if(hasPython)("the process runtime runs a python entrypoint, streams logs, answers function calls and stops", async () => {
	process.env.FOSSANTIR_CONTAINER_RUNTIME = "process";
	const rid = await create("cm process");
	await configure(rid, await pushImage(pythonArchive({ "main.py": worker }, ["python3", "/app/main.py"])));
	await rest("POST", `/deployed-apps/${rid}/start`);
	try {
		const body = await until(
			() => diagnostics(rid),
			(value) => value.logs.some((line: { message: string }) => line.message === "worker up runtime"),
		);
		expect(body.replicaPhase).toBe("RUNNING");
		expect(body.containerStatuses[0]).toMatchObject({ containerName: "main", state: "RUNNING" });
		expect(await runStatus(rid)).toBe("RUNNING");
		const response = await execute(rid, { a: 2, b: 40 });
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ sum: 42 });
		const schemas = await (await rest("GET", `/deployed-apps/${rid}/master/function-schemas`)).json();
		expect(schemas).toEqual([{ functionName: "add" }]);
		await until(
			() => diagnostics(rid),
			(value) => value.logs.some((line: { message: string }) => line.message === "job add"),
		);
	} finally {
		await rest("POST", `/deployed-apps/${rid}/stop`);
	}
	expect(await runStatus(rid)).toBe("STOPPED");
	expect((await diagnostics(rid)).replicas).toEqual([]);
	expect((await execute(rid, { a: 1, b: 1 })).status).toBe(409);
}, 60000);

test.if(hasPython)("a crashing entrypoint reports FAILED, backs off and restarts with its old logs kept", async () => {
	process.env.FOSSANTIR_CONTAINER_RUNTIME = "process";
	const rid = await create("cm crash");
	await configure(
		rid,
		await pushImage(pythonArchive({ "crash.py": 'import sys\nprint("boom", file=sys.stderr)\nsys.exit(3)\n' }, ["python3", "/app/crash.py"])),
	);
	await rest("POST", `/deployed-apps/${rid}/start`);
	try {
		const body = await until(
			() => diagnostics(rid),
			(value) => value.replicaPhase === "FAILED",
		);
		expect(["Error", "CrashLoopBackOff"]).toContain(body.containerStatuses[0].reason);
		expect(body.logs).toContainEqual(expect.objectContaining({ stream: "STDERR", message: "boom" }));
		expect(await runStatus(rid)).toBe("FAILED");
		const backedOff = await until(
			() => diagnostics(rid),
			(value) => value.containerStatuses[0]?.reason === "CrashLoopBackOff",
		);
		expect(backedOff.containerStatuses[0]).toMatchObject({ state: "WAITING" });
		expect(backedOff.containerStatuses[0].message).toContain("exit code 3");
		await until(
			() => diagnostics(rid),
			(value) => value.logs.filter((line: { message: string }) => line.message === "boom").length >= 2,
		);
	} finally {
		await rest("POST", `/deployed-apps/${rid}/stop`);
	}
}, 60000);

const busyboxWorker = `T=$(cat "$MODULE_AUTH_TOKEN"); echo "worker up $MODE"
wget -q -O /dev/null --header "Module-Auth-Token: $T" --post-data '[{"functionName":"echo"}]' "$POST_SCHEMA_URI"
while true; do
  J=$(wget -q -O - --header "Module-Auth-Token: $T" "$GET_JOB_URI")
  if [ -z "$J" ]; then sleep 0.2; continue; fi
  ID=$(echo "$J" | sed 's/.*"jobId":"\\([^"]*\\)".*/\\1/')
  Q=$(echo "$J" | sed 's/.*"query":\\(.*\\),"temporaryCredentialsAuthToken".*/\\1/')
  echo "job $ID"
  wget -q -O /dev/null --header "Module-Auth-Token: $T" --post-data "{\\"echo\\":$Q}" "$POST_RESULT_URI/$ID"
done`;

const hasBusybox =
	hasDocker &&
	Bun.spawnSync(["docker", "image", "inspect", "busybox:1.36"], { stdout: "ignore", stderr: "ignore" }).exitCode === 0;

test.if(hasBusybox)("the docker runtime runs the image, answers function calls and removes the container on stop", async () => {
	process.env.FOSSANTIR_CONTAINER_RUNTIME = "docker";
	const saved = Bun.spawnSync(["docker", "save", "busybox:1.36"], { stdout: "pipe", stderr: "pipe" });
	expect(saved.exitCode).toBe(0);
	const rid = await create("cm docker");
	await configure(rid, await pushImage(new Uint8Array(saved.stdout)), ["sh", "-c"], [busyboxWorker]);
	await rest("POST", `/deployed-apps/${rid}/start`);
	let pod = "";
	try {
		const body = await until(
			() => diagnostics(rid),
			(value) => value.logs.some((line: { message: string }) => line.message === "worker up runtime"),
		);
		pod = body.replicas[0].state.computeServicePodId;
		expect(body.replicaPhase).toBe("RUNNING");
		const response = await execute(rid, { a: 1, b: 2 });
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ echo: { a: 1, b: 2 } });
		expect(await (await rest("GET", `/module-group-multiplexer/schemas?rid=${encodeURIComponent(rid)}`)).json()).toEqual([
			{ functionName: "echo" },
		]);
	} finally {
		await rest("POST", `/deployed-apps/${rid}/stop`);
	}
	const running = () =>
		Promise.resolve(
			Bun.spawnSync(["docker", "ps", "-q", "--filter", `name=fossantir-${pod}`], { stdout: "pipe" }).stdout.toString().trim(),
		);
	await until(running, (value) => value === "", 100);
}, 120000);

const probeWorker = `import os, time
print("probe worker up", flush=True)
time.sleep(0.8)
open("ready", "w").write("1")
print("marked ready", flush=True)
time.sleep(1.5)
if not os.path.exists("restarted"):
    open("restarted", "w").write("1")
    open("dead", "w").write("1")
    print("marked dead", flush=True)
else:
    if os.path.exists("dead"):
        os.remove("dead")
while True:
    time.sleep(0.2)
`;

test.if(hasPython)("readiness gates the replica and a failing liveness probe restarts the container", async () => {
	process.env.FOSSANTIR_CONTAINER_RUNTIME = "process";
	const rid = await create("cm probes");
	await configure(rid, await pushImage(pythonArchive({ "main.py": probeWorker }, ["python3", "/app/main.py"])), [], [], {
		additionalConfig: {
			kubernetesReadinessProbe: { type: "execProbe", execProbe: { command: ["test", "-f", "ready"], timeoutSeconds: 2 } },
			kubernetesLivenessProbe: { type: "execProbe", execProbe: { command: ["test", "!", "-f", "dead"], timeoutSeconds: 2 } },
		},
	});
	await rest("POST", `/deployed-apps/${rid}/start`);
	try {
		const starting = await until(
			() => diagnostics(rid),
			(value) => value.logs.some((line: { message: string }) => line.message === "probe worker up"),
		);
		expect(starting.replicaPhase).toBe("PENDING");
		expect(starting.reason).toBe("ContainersNotReady");
		await until(
			() => diagnostics(rid),
			(value) => value.replicaPhase === "RUNNING",
		);
		const killed = await until(
			() => diagnostics(rid),
			(value) => value.logs.some((line: { message: string }) => line.message.startsWith("liveness probe failed")),
		);
		expect(killed.logs.some((line: { message: string }) => line.message === "marked dead")).toBe(true);
		await until(
			() => diagnostics(rid),
			(value) =>
				value.replicaPhase === "RUNNING" &&
				value.logs.filter((line: { message: string }) => line.message === "probe worker up").length >= 2,
		);
	} finally {
		await rest("POST", `/deployed-apps/${rid}/stop`);
	}
}, 60000);

const slowWorker = worker.replace('    query = job["query"]', '    time.sleep(1.5)\n    query = job["query"]');

test.if(hasPython)("queued function calls scale replicas up to maxReplicas and idle scales them back down", async () => {
	process.env.FOSSANTIR_CONTAINER_RUNTIME = "process";
	const rid = await create("cm scale");
	await configure(rid, await pushImage(pythonArchive({ "main.py": slowWorker }, ["python3", "/app/main.py"])), [], [], {
		scalingConfig: {
			minReplicas: 1,
			maxReplicas: 2,
			concurrencyLimit: 1,
			scaleUpDelay: "0s",
			scaleDownDelay: "PT1S",
			scaleUpLoadThreshold: 1,
			scaleDownLoadThreshold: 0,
		},
	});
	await rest("POST", `/deployed-apps/${rid}/start`);
	try {
		await until(
			() => diagnostics(rid),
			(value) => value.logs.some((line: { message: string }) => line.message === "worker up runtime"),
		);
		expect((await diagnostics(rid)).replicas).toHaveLength(1);
		const calls = [1, 2, 3, 4].map((a) => execute(rid, { a, b: 1 }));
		await until(
			() => diagnostics(rid),
			(value) => value.replicas.length === 2,
		);
		const responses = await Promise.all(calls);
		for (const response of responses) expect(response.status).toBe(200);
		const pods = new Set(
			(await diagnostics(rid)).logs
				.filter((line: { message: string }) => line.message === "job add")
				.map((line: { replicaId: string }) => line.replicaId),
		);
		expect(pods.size).toBe(2);
		await until(
			() => diagnostics(rid),
			(value) => value.replicas.length === 1,
		);
	} finally {
		await rest("POST", `/deployed-apps/${rid}/stop`);
	}
}, 60000);

test("the process runtime reads cpu seconds and resident memory from ps", async () => {
	const minimumCpuMicros = 1_100_000;
	await until(async () => {
		const workUntil = performance.now() + 20;
		while (performance.now() < workUntil) {
			const { user, system } = process.cpuUsage();
			if (user + system >= minimumCpuMicros) return true;
		}
		return false;
	}, (ready) => ready);
	const usage = processUsage(process.pid);
	expect(usage?.memoryBytes).toBeGreaterThan(0);
	expect(usage?.cpuSeconds).toBeGreaterThan(0);
});
