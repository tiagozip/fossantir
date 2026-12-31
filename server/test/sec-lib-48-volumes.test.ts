import { afterAll, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { persistentVolumeDir } from "../lib/container-runtime";
import { startPods, stopPods } from "../lib/compute-module-pods";

const previous = process.env.FOSSANTIR_CONTAINER_RUNTIME;
process.env.FOSSANTIR_CONTAINER_RUNTIME = "process";
afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_CONTAINER_RUNTIME;
	else process.env.FOSSANTIR_CONTAINER_RUNTIME = previous;
});

const plan = (appRid: string, name: string, kind: "persistentVolume" | "contentDirectory") => ({
	appRid,
	telemetryRid: `${appRid}:container`,
	runRid: `ri.deployed-apps.main.run.${crypto.randomUUID()}`,
	replicas: 1,
	volumes: [{ name, kind, files: [] }],
	containers: [
		{
			name: "main",
			image: new Uint8Array([1, 2, 3]),
			unavailableReason: null,
			unavailableMessage: null,
			command: [],
			arguments: [],
			environment: {},
			mounts: [{ volumeName: name, mountPath: "/data" }],
			cpuRequest: null,
			cpuLimit: null,
			memoryRequest: null,
			memoryLimit: null,
		},
	],
});

const appRid = () => `ri.deployed-apps.main.deployed-app.${crypto.randomUUID()}`;

test("a volume named .. never mounts other apps' persistent volumes", () => {
	const victim = appRid();
	const secretDir = persistentVolumeDir(victim, "store");
	mkdirSync(secretDir, { recursive: true });
	writeFileSync(join(secretDir, "secret.txt"), "victim data");
	const attacker = appRid();
	for (const name of ["..", ".", ""]) {
		for (const kind of ["persistentVolume", "contentDirectory"] as const) {
			const [pod] = startPods(plan(attacker, name, kind));
			const sources = (pod?.containers[0]?.spec?.mounts ?? [])
				.filter((mount) => mount.mountPath === "/data")
				.map((mount) => mount.source);
			expect(sources).toEqual([]);
			stopPods(attacker);
		}
	}
	const [pod] = startPods(plan(attacker, "store", "persistentVolume"));
	expect(pod?.containers[0]?.spec?.mounts.find((mount) => mount.mountPath === "/data")?.source).toBe(
		persistentVolumeDir(attacker, "store"),
	);
	stopPods(attacker);
});
