import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	launchContainer,
	parseQuantity,
	runtimeKind,
} from "../lib/container-runtime";

const buildImage = (entrypoint: string[], cmd: string[]) => {
	const staging = mkdtempSync(join(tmpdir(), "fossantir-image-build-"));
	const layer = join(staging, "layer");
	mkdirSync(join(layer, "bin"), { recursive: true });
	mkdirSync(join(layer, "lib", "x86_64-linux-gnu"), { recursive: true });
	mkdirSync(join(layer, "lib64"), { recursive: true });
	writeFileSync(join(layer, "bin", "busybox"), readFileSync("/bin/busybox"), { mode: 0o755 });
	for (const name of ["libc.so.6", "libresolv.so.2"])
		writeFileSync(
			join(layer, "lib", "x86_64-linux-gnu", name),
			readFileSync(`/lib/x86_64-linux-gnu/${name}`),
		);
	writeFileSync(
		join(layer, "lib64", "ld-linux-x86-64.so.2"),
		readFileSync("/lib64/ld-linux-x86-64.so.2"),
		{ mode: 0o755 },
	);
	for (const applet of ["sh", "echo", "cat", "ls", "sleep", "env"])
		Bun.spawnSync(["ln", "-sf", "busybox", join(layer, "bin", applet)]);
	const bundle = join(staging, "bundle");
	mkdirSync(bundle, { recursive: true });
	Bun.spawnSync(["tar", "-cf", join(bundle, "layer.tar"), "-C", layer, "."]);
	writeFileSync(
		join(bundle, "config.json"),
		JSON.stringify({
			architecture: "amd64",
			os: "linux",
			config: { Env: ["PATH=/bin", "FROM_IMAGE=yes"], Entrypoint: entrypoint, Cmd: cmd, WorkingDir: "/" },
		}),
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

const settle = async (container: ReturnType<typeof launchContainer>) => {
	for (let attempt = 0; attempt < 100; attempt++) {
		if (container.state.phase === "TERMINATED") return container.state;
		await Bun.sleep(100);
	}
	container.stop();
	throw new Error("container did not exit");
};

test("quantities parse with kubernetes suffixes", () => {
	expect(parseQuantity("0.5")).toBe(0.5);
	expect(parseQuantity("500m")).toBe(0.5);
	expect(parseQuantity("2G")).toBe(2e9);
	expect(parseQuantity("512Mi")).toBe(512 * 1024 * 1024);
	expect(parseQuantity("bogus")).toBeNull();
	expect(parseQuantity(null)).toBeNull();
});

test.if(runtimeKind() === "bwrap")(
	"a docker archive runs in a sandbox with its environment and mounts",
	async () => {
		const runDir = mkdtempSync(join(tmpdir(), "fossantir-run-"));
		const mount = mkdtempSync(join(tmpdir(), "fossantir-mount-"));
		writeFileSync(join(mount, "payload.txt"), "mounted file\n");
		try {
			const container = launchContainer(runDir, "pod-test", {
				name: "main",
				image: buildImage(["/bin/sh", "-c"], ["echo default"]),
				command: ["/bin/sh", "-c"],
				arguments: ['echo "MODE=$MODE"; echo "FROM_IMAGE=$FROM_IMAGE"; cat /data/payload.txt; echo oops >&2'],
				environment: { MODE: "fast" },
				mounts: [{ source: mount, mountPath: "/data" }],
				limits: { memoryBytes: 256e6, cpuCores: 0.5 },
			});
			const state = await settle(container);
			expect(state).toMatchObject({ phase: "TERMINATED", exitCode: 0, reason: "Completed" });
			const stdout = container.logs
				.filter((line) => line.stream === "STDOUT")
				.map((line) => line.message);
			expect(stdout).toContain("MODE=fast");
			expect(stdout).toContain("FROM_IMAGE=yes");
			expect(stdout).toContain("mounted file");
			expect(
				container.logs.filter((line) => line.stream === "STDERR").map((line) => line.message),
			).toContain("oops");
		} finally {
			rmSync(runDir, { recursive: true, force: true });
			rmSync(mount, { recursive: true, force: true });
		}
	},
	30000,
);

test.if(runtimeKind() === "bwrap")(
	"a failing image entrypoint terminates with its exit code",
	async () => {
		const runDir = mkdtempSync(join(tmpdir(), "fossantir-run-"));
		try {
			const container = launchContainer(runDir, "pod-fail", {
				name: "main",
				image: buildImage(["/bin/sh", "-c"], ["echo bye; exit 3"]),
				command: [],
				arguments: [],
				environment: {},
				mounts: [],
				limits: { memoryBytes: null, cpuCores: null },
			});
			const state = await settle(container);
			expect(state).toMatchObject({ phase: "TERMINATED", exitCode: 3, reason: "Error" });
			expect(container.logs.map((line) => line.message)).toContain("bye");
		} finally {
			rmSync(runDir, { recursive: true, force: true });
		}
	},
	30000,
);
