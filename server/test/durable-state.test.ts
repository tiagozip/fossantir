import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "fs";
import { join } from "path";
import { kvGet, migrate } from "../db";

const ALLOWED = new Set([
	"lib/iceberg.ts",
	"lib/transform-runner.ts",
	"lib/container-runtime.ts",
	"lib/compute/workers/train-worker.ts",
	"lib/compute/local.ts",
	"lib/compute/remote-providers.ts",
	"lib/ml/training.ts",
]);

const sources = (dir: string, base = dir): string[] =>
	readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		const full = join(dir, entry.name);
		if (entry.isDirectory()) return entry.name === "node_modules" ? [] : sources(full, base);
		if (!entry.name.endsWith(".ts") || entry.name.endsWith(".test.ts")) return [];
		return [full.slice(base.length + 1)];
	});

test("no source writes a json file or uses Bun.write for state", () => {
	const root = join(import.meta.dir, "..");
	const offenders = [...sources(join(root, "lib")).map((f) => `lib/${f}`), ...sources(join(root, "services")).map((f) => `services/${f}`)]
		.filter((name) => !ALLOWED.has(name))
		.filter((name) => {
			const text = readFileSync(join(root, name), "utf8");
			return /Bun\.write\(/.test(text) || /(writeFileSync|writeFile)\([^;]*\.json/.test(text);
		});
	expect(offenders).toEqual([]);
});

test("migrate is one memoized promise and kv reads reuse it", async () => {
	await migrate();
	expect(migrate()).toBe(migrate());
	const started = performance.now();
	for (let i = 0; i < 200; i++) await kvGet("durable-state-test", `missing-${i}`);
	expect(performance.now() - started).toBeLessThan(5000);
});
