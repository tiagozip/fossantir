import { SQL } from "bun";

const defaultBase =
	process.env.FOSSANTIR_PG ??
	"postgres://fossantir:fossantir@127.0.0.1:5433/fossantir_test";

export const spawnServer = async (
	label: string,
	env: Record<string, string> = {},
	base = defaultBase,
) => {
	const database = `${process.env.TEST_DB_PREFIX ?? ""}${label}`;
	const probe = Bun.serve({ port: 0, fetch: () => new Response() });
	const port = probe.port;
	probe.stop(true);
	const admin = new SQL(base, { max: 1 });
	await admin.unsafe(`drop database if exists ${database} with (force)`);
	await admin.unsafe(`create database ${database}`);
	await admin.close();
	const origin = `http://localhost:${port}`;
	const proc = Bun.spawn(["bun", "run", "server/index.ts"], {
		cwd: `${import.meta.dir}/../..`,
		env: {
			...process.env,
			PORT: String(port),
			FOSSANTIR_FETCH_HOST: "",
			FOSSANTIR_SOURCES: "0",
			FOSSANTIR_PG: base.replace(/\/[^/]+$/, `/${database}`),
			...env,
		},
		stdout: "pipe",
		stderr: "pipe",
	});
	let output = "";
	const drain = async (stream: ReadableStream<Uint8Array>) => {
		for await (const chunk of stream) output += new TextDecoder().decode(chunk);
	};
	void drain(proc.stdout);
	void drain(proc.stderr);
	const deadline = Date.now() + Number(process.env.TEST_SERVER_BOOT_MS ?? 170_000);
	for (;;) {
		if (proc.exitCode !== null) throw new Error(`server exited early\n${output}`);
		const ok = await fetch(`${origin}/healthz`).then(
			(response) => response.ok,
			() => false,
		);
		if (ok) break;
		if (Date.now() > deadline) {
			proc.kill();
			await proc.exited;
			throw new Error(`server for ${database} did not become ready on ${origin}\n${output.slice(-2000)}`);
		}
		await Bun.sleep(100);
	}
	return {
		origin,
		proc,
		output: () => output,
		stop: async () => {
			proc.kill();
			await proc.exited;
			const cleaner = new SQL(base, { max: 1 });
			await cleaner.unsafe(`drop database if exists ${database} with (force)`);
			await cleaner.close();
		},
	};
};
