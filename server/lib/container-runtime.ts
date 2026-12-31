import {
	existsSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	symlinkSync,
	unlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { dataDir } from "./store";

export type ContainerMount = { source: string; mountPath: string };

export type ContainerLimits = {
	memoryBytes: number | null;
	cpuCores: number | null;
};

export type ContainerSpec = {
	name: string;
	image: Uint8Array;
	command: string[];
	arguments: string[];
	environment: Record<string, string>;
	mounts: ContainerMount[];
	limits: ContainerLimits;
	probePorts?: number[];
};

export type LogLine = { timestamp: string; stream: "STDOUT" | "STDERR"; message: string };

export type ContainerState =
	| { phase: "RUNNING"; startedAt: string }
	| { phase: "TERMINATED"; startedAt: string; finishedAt: string; exitCode: number; reason: string };

export type RunningContainer = {
	name: string;
	podName: string;
	state: ContainerState;
	logs: LogLine[];
	cgroup: string | null;
	stop: () => void;
	sample: () => { cpuSeconds: number; memoryBytes: number };
	exec: (command: string[], timeoutMs: number) => Promise<number>;
	httpHost: (port: number) => string | null;
};

const runWithTimeout = async (argv: string[], timeoutMs: number, options: { cwd?: string; env?: Record<string, string> } = {}) => {
	try {
		const child = Bun.spawn(argv, { ...options, stdin: "ignore", stdout: "ignore", stderr: "ignore" });
		const timer = setTimeout(() => {
			try {
				child.kill("SIGKILL");
			} catch {}
		}, timeoutMs);
		const code = await child.exited;
		clearTimeout(timer);
		return code;
	} catch {
		return 127;
	}
};

const cpuTime = (value: string) => {
	const [clock, days] = value.trim().split("-").reverse() as [string, string | undefined];
	const seconds = clock
		.split(":")
		.map(Number)
		.reduce((total, part) => total * 60 + part, 0);
	return Number.isFinite(seconds) ? seconds + Number(days ?? 0) * 86400 : 0;
};

export const processUsage = (pid: number) => {
	const result = Bun.spawnSync(["ps", "-o", "rss=,time=", "-p", String(pid)], {
		stdout: "pipe",
		stderr: "ignore",
	});
	const [rss, time] = result.stdout.toString().trim().split(/\s+/);
	if (!rss || !time) return null;
	return { cpuSeconds: cpuTime(time), memoryBytes: Number(rss) * 1024 };
};

const logLimit = 500;
const cgroupRoot = "/sys/fs/cgroup";
const cgroupParent = `${cgroupRoot}/fossantir-compute-modules`;

const which = (binary: string) => {
	for (const dir of (process.env.PATH ?? "/usr/bin:/bin:/usr/sbin:/sbin").split(":"))
		if (dir && existsSync(join(dir, binary))) return join(dir, binary);
	return undefined;
};

let cachedSandbox: string | null | undefined;

export const sandboxBinary = () => {
	if (cachedSandbox === undefined) cachedSandbox = which("bwrap") ?? null;
	return cachedSandbox;
};

export type RuntimeKind = "docker" | "bwrap" | "process" | "off";

let cachedDocker: boolean | undefined;

export const dockerAvailable = () => {
	if (cachedDocker === undefined) {
		const binary = which("docker");
		cachedDocker =
			binary !== undefined &&
			Bun.spawnSync([binary, "info", "--format", "{{.ServerVersion}}"], {
				stdout: "pipe",
				stderr: "pipe",
				timeout: 5000,
			}).exitCode === 0;
	}
	return cachedDocker;
};

export const runtimeKind = (): RuntimeKind => {
	const wanted = process.env.FOSSANTIR_CONTAINER_RUNTIME;
	if (wanted === "off") return "off";
	if (wanted === "docker") return dockerAvailable() ? "docker" : "off";
	if (wanted === "bwrap") return sandboxBinary() ? "bwrap" : "off";
	if (wanted === "process") return "process";
	if (dockerAvailable()) return "docker";
	if (sandboxBinary()) return "bwrap";
	return "process";
};

export const runtimeAvailable = () => runtimeKind() !== "off";

const cgroupsAvailable = () => {
	if (!existsSync(`${cgroupRoot}/cgroup.controllers`)) return false;
	try {
		mkdirSync(cgroupParent, { recursive: true });
		writeFileSync(`${cgroupParent}/cgroup.subtree_control`, "+memory +cpu +pids");
		return true;
	} catch {
		return false;
	}
};

export const parseQuantity = (value: string | null | undefined) => {
	if (!value) return null;
	const match = /^([0-9]*\.?[0-9]+)\s*([a-zA-Z]*)$/.exec(value.trim());
	if (!match) return null;
	const amount = Number(match[1]);
	if (!Number.isFinite(amount)) return null;
	const scales: Record<string, number> = {
		"": 1,
		m: 0.001,
		k: 1e3,
		K: 1e3,
		M: 1e6,
		G: 1e9,
		T: 1e12,
		Ki: 1024,
		Mi: 1024 ** 2,
		Gi: 1024 ** 3,
		Ti: 1024 ** 4,
	};
	const scale = scales[match[2]];
	return scale === undefined ? null : amount * scale;
};

type ImageConfig = {
	entrypoint: string[];
	command: string[];
	environment: Record<string, string>;
	workingDir: string;
};

const tarEntries = (archive: string) => {
	const result = Bun.spawnSync(["tar", "-tf", archive], { stdout: "pipe", stderr: "pipe" });
	if (result.exitCode !== 0)
		throw new Error(`tar failed: ${result.stderr.toString().trim() || "unknown error"}`);
	return result.stdout
		.toString()
		.split("\n")
		.filter((line) => line.length > 0);
};

const dropLinkedParents = (into: string, entries: string[]) => {
	const checked = new Set<string>();
	for (const entry of entries) {
		const parts = entry.split("/").filter((part) => part && part !== ".");
		let prefix = "";
		for (const part of parts.slice(0, -1)) {
			prefix = prefix ? `${prefix}/${part}` : part;
			if (checked.has(prefix)) continue;
			checked.add(prefix);
			const target = join(into, prefix);
			if (!existsSync(target) && !isLink(target)) break;
			if (isLink(target)) unlinkSync(target);
		}
	}
};

const isLink = (path: string) => {
	try {
		return lstatSync(path).isSymbolicLink();
	} catch {
		return false;
	}
};

const untar = (archive: string, into: string) => {
	mkdirSync(into, { recursive: true });
	dropLinkedParents(into, tarEntries(archive));
	const result = Bun.spawnSync(["tar", "-xf", archive, "-C", into], {
		stdout: "pipe",
		stderr: "pipe",
	});
	if (result.exitCode !== 0)
		throw new Error(`tar failed: ${result.stderr.toString().trim() || "unknown error"}`);
};

const readJson = (path: string) => JSON.parse(readFileSync(path, "utf8"));

export const extractImage = (image: Uint8Array, rootfs: string) => {
	const staging = mkdtempSync(join(tmpdir(), "fossantir-image-"));
	try {
		const archive = join(staging, "image.tar");
		writeFileSync(archive, image);
		const unpacked = join(staging, "unpacked");
		untar(archive, unpacked);
		const manifestPath = join(unpacked, "manifest.json");
		if (!existsSync(manifestPath))
			throw new Error("image is not a docker archive: no manifest.json");
		const manifest = readJson(manifestPath);
		const entry = Array.isArray(manifest) ? manifest[0] : undefined;
		if (!entry || !Array.isArray(entry.Layers))
			throw new Error("image manifest has no layers");
		mkdirSync(rootfs, { recursive: true });
		for (const layer of entry.Layers) {
			const layerPath = join(unpacked, String(layer));
			if (!existsSync(layerPath)) throw new Error(`image layer missing: ${layer}`);
			untar(layerPath, rootfs);
		}
		const configPath = entry.Config ? join(unpacked, String(entry.Config)) : undefined;
		const raw = configPath && existsSync(configPath) ? readJson(configPath) : {};
		const config = raw.config ?? raw.Config ?? {};
		const environment: Record<string, string> = {};
		for (const pair of Array.isArray(config.Env) ? config.Env : []) {
			const text = String(pair);
			const cut = text.indexOf("=");
			if (cut > 0) environment[text.slice(0, cut)] = text.slice(cut + 1);
		}
		const parsed: ImageConfig = {
			entrypoint: (Array.isArray(config.Entrypoint) ? config.Entrypoint : []).map(String),
			command: (Array.isArray(config.Cmd) ? config.Cmd : []).map(String),
			environment,
			workingDir: typeof config.WorkingDir === "string" && config.WorkingDir ? config.WorkingDir : "/",
		};
		return parsed;
	} finally {
		rmSync(staging, { recursive: true, force: true });
	}
};

const readCgroupNumber = (path: string) => {
	try {
		return Number(readFileSync(path, "utf8").trim());
	} catch {
		return 0;
	}
};

const readCpuSeconds = (cgroup: string | null) => {
	if (!cgroup) return 0;
	try {
		const text = readFileSync(`${cgroup}/cpu.stat`, "utf8");
		const line = text.split("\n").find((row) => row.startsWith("usage_usec "));
		return line ? Number(line.split(" ")[1]) / 1e6 : 0;
	} catch {
		return 0;
	}
};

const removeCgroup = (cgroup: string | null) => {
	if (!cgroup) return;
	try {
		writeFileSync(`${cgroup}/cgroup.kill`, "1");
	} catch {}
	try {
		rmSync(cgroup, { recursive: false, force: true });
	} catch {}
};

const safeMountPath = (mountPath: string) => {
	const absolute = resolve("/", mountPath);
	return absolute === "/" ? null : absolute;
};

export const launchContainer = (
	runDir: string,
	podName: string,
	spec: ContainerSpec,
): RunningContainer => {
	const kind = runtimeKind();
	if (kind === "docker") return launchDocker(runDir, podName, spec);
	if (kind === "process") return launchProcess(runDir, podName, spec);
	if (kind === "off") throw new Error("the container runtime is turned off");
	return launchSandboxed(runDir, podName, spec);
};

const trackProcess = (
	spec: ContainerSpec,
	podName: string,
	child: ReturnType<typeof Bun.spawn>,
	cleanup: () => void,
): RunningContainer => {
	const startedAt = new Date().toISOString();
	let stopped = false;
	let last = { cpuSeconds: 0, memoryBytes: 0 };
	const container: RunningContainer = {
		name: spec.name,
		podName,
		state: { phase: "RUNNING", startedAt },
		logs: [],
		cgroup: null,
		stop: () => {
			stopped = true;
			cleanup();
			try {
				child.kill("SIGKILL");
			} catch {}
		},
		sample: () => {
			if (container.state.phase !== "RUNNING") return last;
			last = processUsage(child.pid) ?? last;
			return last;
		},
		exec: async () => 127,
		httpHost: () => null,
	};
	const append = (stream: "STDOUT" | "STDERR", chunk: string) => {
		for (const line of chunk.split("\n")) {
			if (!line) continue;
			container.logs.push({ timestamp: new Date().toISOString(), stream, message: line });
		}
		if (container.logs.length > logLimit) container.logs.splice(0, container.logs.length - logLimit);
	};
	const drain = async (stream: ReadableStream<Uint8Array>, name: "STDOUT" | "STDERR") => {
		const decoder = new TextDecoder();
		for await (const chunk of stream) append(name, decoder.decode(chunk, { stream: true }));
	};
	void drain(child.stdout as ReadableStream<Uint8Array>, "STDOUT").catch(() => {});
	void drain(child.stderr as ReadableStream<Uint8Array>, "STDERR").catch(() => {});
	void child.exited.then((exitCode) => {
		last = { cpuSeconds: last.cpuSeconds, memoryBytes: 0 };
		container.state = {
			phase: "TERMINATED",
			startedAt,
			finishedAt: new Date().toISOString(),
			exitCode,
			reason: stopped ? "Completed" : exitCode === 0 ? "Completed" : exitCode === 137 ? "OOMKilled" : "Error",
		};
		cleanup();
	});
	return container;
};

const dockerName = (podName: string, name: string) =>
	`fossantir-${podName}-${name}`.replace(/[^a-zA-Z0-9_.-]/g, "-").slice(0, 120);

const loadDockerImage = (image: Uint8Array, runDir: string) => {
	mkdirSync(runDir, { recursive: true });
	const archive = join(runDir, `image-${crypto.randomUUID()}.tar`);
	writeFileSync(archive, image);
	try {
		const result = Bun.spawnSync(["docker", "load", "-q", "-i", archive], {
			stdout: "pipe",
			stderr: "pipe",
		});
		const output = `${result.stdout.toString()}\n${result.stderr.toString()}`;
		if (result.exitCode !== 0) throw new Error(`docker load failed: ${output.trim() || "unknown error"}`);
		const loaded = [...output.matchAll(/Loaded image(?: ID)?: (\S+)/g)].map((match) => match[1]);
		const reference = loaded.at(-1);
		if (!reference) throw new Error(`docker load printed no image: ${output.trim()}`);
		return reference;
	} finally {
		rmSync(archive, { force: true });
	}
};

export const dockerHostAlias = "host.docker.internal";

const launchDocker = (runDir: string, podName: string, spec: ContainerSpec): RunningContainer => {
	const reference = loadDockerImage(spec.image, runDir);
	const name = dockerName(podName, spec.name);
	Bun.spawnSync(["docker", "rm", "-f", name], { stdout: "ignore", stderr: "ignore" });
	const args = ["docker", "run", "--rm", "--name", name, "--label", "fossantir.compute-module=1"];
	args.push(`--add-host=${dockerHostAlias}:host-gateway`);
	for (const [key, value] of Object.entries(spec.environment)) args.push("-e", `${key}=${value}`);
	for (const mount of spec.mounts) {
		const target = safeMountPath(mount.mountPath);
		if (!target) continue;
		mkdirSync(mount.source, { recursive: true });
		args.push("-v", `${resolve(mount.source)}:${target}`);
	}
	if (spec.limits.memoryBytes) args.push("--memory", String(Math.max(6 << 20, Math.round(spec.limits.memoryBytes))));
	if (spec.limits.cpuCores) args.push("--cpus", String(spec.limits.cpuCores));
	for (const port of spec.probePorts ?? []) args.push("-p", `127.0.0.1::${port}`);
	if (spec.command.length) args.push("--entrypoint", spec.command[0] ?? "");
	args.push(reference, ...spec.command.slice(1), ...spec.arguments);
	const child = Bun.spawn(args, { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
	const container = trackProcess(spec, podName, child, () => {
		Bun.spawnSync(["docker", "rm", "-f", name], { stdout: "ignore", stderr: "ignore" });
	});
	let usage = { cpuSeconds: 0, memoryBytes: 0 };
	let sampledAt = Date.now();
	container.sample = () => {
		if (container.state.phase !== "RUNNING") return usage;
		const result = Bun.spawnSync(
			["docker", "stats", "--no-stream", "--format", "{{.CPUPerc}}|{{.MemUsage}}", name],
			{ stdout: "pipe", stderr: "ignore" },
		);
		const [percent, memory] = result.stdout.toString().trim().split("|");
		const at = Date.now();
		const share = Number.parseFloat(percent ?? "") / 100;
		const used = memory?.split("/")[0]?.trim().replace(/B$/, "") ?? "";
		usage = {
			cpuSeconds: usage.cpuSeconds + (Number.isFinite(share) ? share * ((at - sampledAt) / 1000) : 0),
			memoryBytes: parseQuantity(used) ?? usage.memoryBytes,
		};
		sampledAt = at;
		return usage;
	};
	container.exec = (command, timeoutMs) => runWithTimeout(["docker", "exec", name, ...command], timeoutMs);
	container.httpHost = (port) => {
		const result = Bun.spawnSync(["docker", "port", name, `${port}/tcp`], { stdout: "pipe", stderr: "ignore" });
		const bound = result.stdout.toString().split("\n").find((line) => line.startsWith("127.0.0.1:"));
		return bound?.trim() ?? null;
	};
	return container;
};

const interpreters = ["bun", "node", "python3", "python", "sh", "bash"];

const launchProcess = (runDir: string, podName: string, spec: ContainerSpec): RunningContainer => {
	const rootfs = join(runDir, spec.name, "rootfs");
	const config = extractImage(spec.image, rootfs);
	const command = spec.command.length ? spec.command : config.entrypoint;
	const args = spec.command.length
		? spec.arguments
		: spec.arguments.length
			? spec.arguments
			: config.command;
	const argv = [...command, ...args];
	const program = argv[0];
	if (!program) throw new Error("container has no command and the image has no entrypoint");
	const base = program.split("/").at(-1) ?? program;
	const interpreter = interpreters.includes(base) ? which(base) : undefined;
	if (!interpreter)
		throw new Error(
			`the process runtime only runs ${interpreters.join(", ")} entrypoints, not ${program}: install docker to run this image`,
		);
	const mounts = spec.mounts.flatMap((mount) => {
		const target = safeMountPath(mount.mountPath);
		return target ? [{ source: resolve(mount.source), target }] : [];
	});
	for (const mount of mounts) {
		mkdirSync(mount.source, { recursive: true });
		const link = join(rootfs, mount.target);
		mkdirSync(dirname(link), { recursive: true });
		rmSync(link, { recursive: true, force: true });
		symlinkSync(mount.source, link);
	}
	const hostPath = (value: string) => {
		const mount = mounts.find((entry) => value === entry.target || value.startsWith(`${entry.target}/`));
		if (mount) return `${mount.source}${value.slice(mount.target.length)}`;
		return value.startsWith("/") && existsSync(join(rootfs, value)) ? join(rootfs, value) : value;
	};
	const environment: Record<string, string> = {};
	for (const [key, value] of Object.entries({ ...config.environment, ...spec.environment }))
		environment[key] = hostPath(value);
	const cwd = join(rootfs, config.workingDir);
	mkdirSync(cwd, { recursive: true });
	const child = Bun.spawn([interpreter, ...argv.slice(1).map(hostPath)], {
		env: { ...environment, PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: rootfs },
		cwd,
		stdin: "ignore",
		stdout: "pipe",
		stderr: "pipe",
	});
	const container = trackProcess(spec, podName, child, () => {});
	container.exec = (probe, timeoutMs) => {
		const [first, ...rest] = probe;
		if (!first) return Promise.resolve(127);
		const resolved = first.startsWith("/") && !existsSync(join(rootfs, first)) ? (which(first.split("/").at(-1) ?? first) ?? first) : hostPath(first);
		return runWithTimeout([resolved, ...rest.map(hostPath)], timeoutMs, {
			cwd,
			env: { ...environment, PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: rootfs },
		});
	};
	container.httpHost = (port) => `127.0.0.1:${port}`;
	return container;
};

const launchSandboxed = (
	runDir: string,
	podName: string,
	spec: ContainerSpec,
): RunningContainer => {
	const sandbox = sandboxBinary();
	if (!sandbox) throw new Error("no sandbox binary: install bubblewrap (bwrap)");
	const rootfs = join(runDir, spec.name, "rootfs");
	const config = extractImage(spec.image, rootfs);
	const command = spec.command.length ? spec.command : config.entrypoint;
	const args = spec.command.length
		? spec.arguments
		: spec.arguments.length
			? spec.arguments
			: config.command;
	const argv = [...command, ...args];
	if (argv.length === 0) throw new Error("container has no command and the image has no entrypoint");
	const environment = { ...config.environment, ...spec.environment };
	const binds: string[] = [];
	for (const mount of spec.mounts) {
		const target = safeMountPath(mount.mountPath);
		if (!target) continue;
		mkdirSync(mount.source, { recursive: true });
		mkdirSync(join(rootfs, target), { recursive: true });
		binds.push("--bind", mount.source, target);
	}
	let cgroup: string | null = null;
	if (cgroupsAvailable()) {
		cgroup = `${cgroupParent}/${podName}-${spec.name}`;
		try {
			mkdirSync(cgroup, { recursive: true });
			if (spec.limits.memoryBytes)
				writeFileSync(`${cgroup}/memory.max`, String(Math.max(1 << 20, Math.round(spec.limits.memoryBytes))));
			if (spec.limits.cpuCores)
				writeFileSync(
					`${cgroup}/cpu.max`,
					`${Math.max(1000, Math.round(spec.limits.cpuCores * 100000))} 100000`,
				);
		} catch {
			cgroup = null;
		}
	}
	const sandboxArgs = [
		"--bind",
		rootfs,
		"/",
		"--dev",
		"/dev",
		"--proc",
		"/proc",
		"--tmpfs",
		"/tmp",
		"--unshare-pid",
		"--unshare-net",
		"--unshare-uts",
		"--unshare-ipc",
		"--die-with-parent",
		"--new-session",
		"--chdir",
		config.workingDir,
		...binds,
		"--",
		...argv,
	];
	const startedAt = new Date().toISOString();
	const container: RunningContainer = {
		name: spec.name,
		podName,
		state: { phase: "RUNNING", startedAt },
		logs: [],
		cgroup,
		stop: () => {},
		exec: (probe, timeoutMs) =>
			runWithTimeout(
				[sandbox, "--bind", rootfs, "/", "--dev", "/dev", "--proc", "/proc", "--chdir", config.workingDir, ...binds, "--", ...probe],
				timeoutMs,
				{ env: { ...environment, PATH: environment.PATH ?? "/usr/local/bin:/usr/bin:/bin" } },
			),
		httpHost: () => null,
		sample: () => ({
			cpuSeconds: readCpuSeconds(cgroup),
			memoryBytes: cgroup ? readCgroupNumber(`${cgroup}/memory.current`) : 0,
		}),
	};
	const append = (stream: "STDOUT" | "STDERR", chunk: string) => {
		for (const line of chunk.split("\n")) {
			if (!line) continue;
			container.logs.push({ timestamp: new Date().toISOString(), stream, message: line });
		}
		if (container.logs.length > logLimit) container.logs.splice(0, container.logs.length - logLimit);
	};
	const launch = cgroup
		? [
				"/bin/sh",
				"-c",
				'echo $$ > "$1" 2>/dev/null; shift; exec "$@"',
				"sh",
				`${cgroup}/cgroup.procs`,
				sandbox,
				...sandboxArgs,
			]
		: [sandbox, ...sandboxArgs];
	const child = Bun.spawn(launch, {
		env: { ...environment, PATH: environment.PATH ?? "/usr/local/bin:/usr/bin:/bin" },
		cwd: dirname(rootfs),
		stdin: "ignore",
		stdout: "pipe",
		stderr: "pipe",
	});
	const drain = async (stream: ReadableStream<Uint8Array>, name: "STDOUT" | "STDERR") => {
		const decoder = new TextDecoder();
		for await (const chunk of stream) append(name, decoder.decode(chunk, { stream: true }));
	};
	void drain(child.stdout as ReadableStream<Uint8Array>, "STDOUT").catch(() => {});
	void drain(child.stderr as ReadableStream<Uint8Array>, "STDERR").catch(() => {});
	let lastCpu = 0;
	let lastMemory = 0;
	void child.exited.then((exitCode) => {
		const snapshot = container.sample();
		lastCpu = snapshot.cpuSeconds || lastCpu;
		lastMemory = snapshot.memoryBytes || lastMemory;
		container.state = {
			phase: "TERMINATED",
			startedAt,
			finishedAt: new Date().toISOString(),
			exitCode,
			reason: exitCode === 0 ? "Completed" : exitCode === 137 ? "OOMKilled" : "Error",
		};
		container.sample = () => ({ cpuSeconds: lastCpu, memoryBytes: lastMemory });
		removeCgroup(cgroup);
	});
	container.stop = () => {
		try {
			child.kill("SIGKILL");
		} catch {}
		removeCgroup(cgroup);
	};
	return container;
};

export const runsDir = join(dataDir, "compute-module-runs");

export const persistentVolumeDir = (appRid: string, volumeName: string) =>
	join(dataDir, "compute-module-volumes", encodeURIComponent(appRid), encodeURIComponent(volumeName));
