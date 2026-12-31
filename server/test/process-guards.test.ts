import { expect, test } from "bun:test";

test("an unhandled rejection is logged and survived, an uncaught exception is logged and exits 1", async () => {
	const proc = Bun.spawn(["bun", "server/test/fixtures/process-guards.ts"], {
		cwd: `${import.meta.dir}/../..`,
		env: { ...process.env, FOSSANTIR_LOG_FORMAT: "json" },
		stdout: "pipe",
		stderr: "pipe",
	});
	const [stdout, stderr] = await Promise.all([
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
	]);
	expect(await proc.exited).toBe(1);
	const lines = `${stdout}\n${stderr}`
		.split("\n")
		.filter((line) => line.startsWith("{"))
		.map((line) => JSON.parse(line));
	expect(
		lines.find((line) => line.message === "unhandled rejection")?.error,
	).toContain("boom-rejection");
	expect(stdout).toContain("alive after rejection");
	expect(
		lines.find((line) => line.message === "uncaught exception")?.error,
	).toContain("boom-exception");
	expect(stdout).not.toContain("alive after exception");
}, 30000);
