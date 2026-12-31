import { SQL } from "bun";
import { capToken } from "../../scripts/cap-token.cjs";

const base = process.env.FOSSANTIR_PG ?? "postgres://fossantir:fossantir@127.0.0.1:5433/fossantir_test";

export const startServer = async (name: string, env: Record<string, string> = {}) => {
	const database = `${process.env.TEST_DB_PREFIX ?? ""}${name}`;
	const probe = Bun.serve({ port: 0, fetch: () => new Response() });
	const port = probe.port;
	probe.stop(true);
	const admin = new SQL(base);
	const existing = await admin`select 1 from pg_database where datname = ${database}`;
	if (existing.length) await admin.unsafe(`drop database if exists ${database} with (force)`);
	await admin.unsafe(`create database ${database}`);
	await admin.close();
	const pg = base.replace(/\/[^/]+$/, `/${database}`);
	const origin = `http://localhost:${port}`;
	const server = Bun.spawn(["bun", "run", "server/index.ts"], {
		cwd: `${import.meta.dir}/../..`,
		env: { ...process.env, PORT: String(port), FOSSANTIR_FETCH_HOST: "", FOSSANTIR_SOURCES: "0", FOSSANTIR_CAP_DIFFICULTY: "1", FOSSANTIR_PG: pg, ...env },
		stdout: "ignore",
		stderr: "pipe",
	});
	const deadline = Date.now() + Number(process.env.TEST_SERVER_BOOT_MS ?? 170_000);
	for (;;) {
		if (server.exitCode !== null) throw new Error(await new Response(server.stderr).text());
		const ok = await fetch(`${origin}/login/methods`).then(
			(r) => r.ok,
			() => false,
		);
		if (ok) break;
		if (Date.now() > deadline) {
			server.kill();
			await server.exited;
			throw new Error(`server for ${database} did not become ready on ${origin}`);
		}
		await Bun.sleep(100);
	}
	return {
		origin,
		pg,
		stop: async () => {
			server.kill();
			await server.exited;
		},
	};
};

export const cookiesOf = (response: Response) =>
	Object.fromEntries(
		response.headers
			.getSetCookie()
			.map((c) => c.split(";")[0])
			.map((c) => [c.slice(0, c.indexOf("=")), c.slice(c.indexOf("=") + 1)]),
	);

export const login = async (origin: string, username: string, password: string) => {
	const response = await fetch(`${origin}/login/password`, {
		method: "POST",
		headers: { "content-type": "application/json", origin },
		body: JSON.stringify({ capToken: await capToken(origin), username, password }),
	});
	const cookies = cookiesOf(response);
	return {
		response,
		cookie: `FOSSANTIR_SESSION=${cookies.FOSSANTIR_SESSION}`,
		jwt: cookies.PALANTIR_TOKEN as string,
	};
};
