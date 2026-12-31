import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const shell = readFileSync(join(root, "shells", "training.html"), "utf8");
const decoded = shell.replaceAll("&quot;", '"');

test("training shell mounts the training-app entrypoint", () => {
	expect(shell).toContain('<base href="/workspace/training-app/">');
	expect(shell).toContain(
		'name="x-workspace-current-application-name" content="training-app"',
	);
	expect(decoded).toContain('"entrypoint":"training-app"');
	expect(decoded).toContain("foundry-frontend-training");
});

test("training shell links the workspace route map", () => {
	expect(decoded).toContain('"training-app":"/workspace/training"');
});

test("training shell scripts exist in the bundle corpus", () => {
	const bundles = join(root, "..", "bundles", "frontend");
	if (!existsSync(bundles)) return;
	const hashes = [
		...decoded.matchAll(
			/content-addressable-storage\/frontend\/([0-9a-f]{64}\.(?:js|css))/g,
		),
	].map((m) => m[1]);
	expect(hashes.length).toBeGreaterThan(5);
	for (const h of hashes) expect(existsSync(join(bundles, h))).toBe(true);
});
