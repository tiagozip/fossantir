import { chownSync, existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const debianRoot = "/usr/lib/postgresql";
const debianBins = existsSync(debianRoot)
	? readdirSync(debianRoot)
			.sort((a, b) => Number(b) - Number(a))
			.map((version) => join(debianRoot, version, "bin"))
	: [];
const binary = (name: string) =>
	Bun.which(name) ?? Bun.which(name, { PATH: debianBins.join(":") });
const initdb = binary("initdb");
const pgCtl = binary("pg_ctl");

const idOf = (flag: string) => {
	const { exitCode, stdout } = Bun.spawnSync(["id", flag, "postgres"]);
	return exitCode === 0 ? Number(stdout.toString()) : undefined;
};
const isRoot = process.getuid?.() === 0;
const uid = isRoot ? idOf("-u") : undefined;
const gid = isRoot ? idOf("-g") : undefined;
const runuser = isRoot ? Bun.which("runuser") : null;
const canDropRoot = runuser && uid !== undefined && gid !== undefined;

export const privatePostgresAvailable = () =>
	Boolean(initdb && pgCtl && (!isRoot || canDropRoot));

export const startPrivatePostgres = async () => {
	if (!initdb || !pgCtl) throw new Error("initdb and pg_ctl are required");
	const probe = Bun.serve({ port: 0, fetch: () => new Response() });
	const port = probe.port;
	probe.stop(true);
	const dir = mkdtempSync(join(tmpdir(), "private-pg-"));
	if (uid !== undefined && gid !== undefined) chownSync(dir, uid, gid);
	const data = join(dir, "data");
	const run = async (args: string[]) => {
		const command = runuser ? [runuser, "-u", "postgres", "--", ...args] : args;
		const proc = Bun.spawn(command, {
			cwd: dir,
			stdout: "pipe",
			stderr: "pipe",
			env: { ...process.env, LC_ALL: "en_US.UTF-8", LANG: "en_US.UTF-8" },
		});
		const [out, err] = await Promise.all([
			new Response(proc.stdout).text(),
			new Response(proc.stderr).text(),
		]);
		if ((await proc.exited) !== 0) throw new Error(`${args[0]} failed\n${out}${err}`);
	};
	const kill = () => run([pgCtl, "-D", data, "-m", "immediate", "-w", "stop"]);
	await run([initdb, "-D", data, "-U", "fossantir", "--auth=trust", "--locale=C", "-E", "UTF8"]);
	await run([
		pgCtl,
		"-D",
		data,
		"-w",
		"-l",
		join(dir, "log"),
		"-o",
		`-p ${port} -c listen_addresses=127.0.0.1 -c unix_socket_directories= -c fsync=off`,
		"start",
	]);
	return {
		port,
		url: `postgres://fossantir@127.0.0.1:${port}/postgres`,
		stop: async () => {
			await kill().catch(() => undefined);
			rmSync(dir, { recursive: true, force: true });
		},
		kill,
	};
};
