import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.FOSSANTIR_CONNECTOR_ALLOW_PRIVATE = "1";

const probe = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
const port = Number(process.env.FAMILY_SSHD_PORT ?? probe.port);
probe.stop(true);
const sftpServer = ["/usr/libexec/sftp-server", "/usr/lib/openssh/sftp-server"].find(existsSync);
const available =
	existsSync("/usr/sbin/sshd") &&
	Boolean(sftpServer) &&
	Boolean(Bun.which("ssh-keygen")) &&
	Boolean(Bun.which("ssh"));

await import("../lib/family/kinds");
const { familyKind, resolveConfig } = await import("../lib/family/core");

const kind = () => {
	const k = familyKind("sftp");
	if (!k) throw new Error("missing sftp");
	return k;
};

const work = mkdtempSync(join(tmpdir(), "fossantir-sshd-"));
const data = join(work, "data");
let sshd: ReturnType<typeof Bun.spawn> | undefined;
let hostKey = "";
let privateKey = "";

beforeAll(async () => {
	if (!available) return;
	mkdirSync(join(data, "sub"), { recursive: true });
	writeFileSync(join(data, "a.csv"), "id,name\n1,ada\n2,grace\n");
	writeFileSync(join(data, "sub", "b.csv"), "id,name\n3,linus\n");
	writeFileSync(join(data, "ignore.md"), "x");
	const big = ["id,v"];
	for (let i = 0; i < 20000; i++) big.push(`${i},${"x".repeat(20)}`);
	writeFileSync(join(data, "big.csv"), `${big.join("\n")}\n`);
	for (const name of ["host", "user"])
		await Bun.spawn(["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-f", join(work, name)]).exited;
	writeFileSync(join(work, "authorized_keys"), readFileSync(join(work, "user.pub")));
	writeFileSync(
		join(work, "sshd_config"),
		[
			`Port ${port}`,
			"ListenAddress 127.0.0.1",
			`HostKey ${join(work, "host")}`,
			`AuthorizedKeysFile ${join(work, "authorized_keys")}`,
			`PidFile ${join(work, "sshd.pid")}`,
			"PasswordAuthentication no",
			"KbdInteractiveAuthentication no",
			"UsePAM no",
			"StrictModes no",
			`Subsystem sftp ${sftpServer}`, 
		].join("\n"),
	);
	sshd = Bun.spawn(["/usr/sbin/sshd", "-D", "-e", "-f", join(work, "sshd_config")], {
		stdout: "ignore",
		stderr: "ignore",
	});
	hostKey = readFileSync(join(work, "host.pub"), "utf8").trim().split(" ").slice(0, 2).join(" ");
	privateKey = readFileSync(join(work, "user"), "utf8");
	process.env.FAMILY_SFTP_KEY = privateKey;
	for (let i = 0; i < 50; i++) {
		try {
			const socket = await Bun.connect({ hostname: "127.0.0.1", port, socket: { data() {}, open(s) { s.end(); } } });
			socket.end();
			break;
		} catch {
			await Bun.sleep(100);
		}
	}
}, 180_000);

afterAll(() => {
	sshd?.kill();
	rmSync(work, { recursive: true, force: true });
});

const base = () => ({
	host: "127.0.0.1",
	port,
	username: process.env.USER ?? "",
	privateKey: "env:FAMILY_SFTP_KEY",
	hostKey,
});

const resolved = (extra: Record<string, unknown> = {}) =>
	resolveConfig(kind(), { ...base(), ...extra });

describe.skipIf(!available)("sftp over a real sshd", () => {
	test("connects with a verified host key and lists folders", async () => {
		expect(await kind().test(resolved({ path: data }))).toBe("connected");
		const entries = await kind().explore(resolved(), data);
		expect(entries.map((e) => [e.name, e.kind])).toEqual([
			["sub", "directory"],
			["a.csv", "file"],
			["big.csv", "file"],
			["ignore.md", "file"],
		]);
		expect(entries.find((e) => e.name === "a.csv")?.size).toBe(22);
	});

	test("reads one file and every csv under a folder recursively", async () => {
		const one = await kind().read(resolved({ path: join(data, "a.csv") }), {
			limit: 100,
			cursor: null,
			incremental: false,
		});
		expect(one.rows).toEqual([
			{ id: "1", name: "ada" },
			{ id: "2", name: "grace" },
		]);
		const all = await kind().read(resolved({ path: data, pattern: "?.csv" }), {
			limit: 100,
			cursor: null,
			incremental: false,
		});
		expect(all.rows.map((r) => r.name)).toEqual(["ada", "grace", "linus"]);
	});

	test("reads a multi chunk file with pipelined requests", async () => {
		const out = await kind().read(resolved({ path: join(data, "big.csv"), rowLimit: 100000 }), {
			limit: 100000,
			cursor: null,
			incremental: false,
		});
		expect(out.rows).toHaveLength(20000);
		expect(out.rows.at(-1)).toEqual({ id: "19999", v: "x".repeat(20) });
	});

	test("incremental sync detects changed files by size and mtime", async () => {
		const cfg = resolved({ path: data, pattern: "?.csv", incremental: true });
		const first = await kind().read(cfg, { limit: 100, cursor: null, incremental: true });
		expect(first.rows).toHaveLength(3);
		writeFileSync(join(data, "sub", "c.csv"), "id,name\n4,new\n");
		const second = await kind().read(cfg, { limit: 100, cursor: first.cursor, incremental: true });
		expect(second.rows.map((r) => r.name)).toEqual(["ada", "grace", "linus", "new"]);
		writeFileSync(join(data, "sub", "c.csv"), "id,name\n4,updated\n5,extra\n");
		const third = await kind().read(cfg, { limit: 100, cursor: second.cursor, incremental: true });
		expect(third.rows.map((r) => r.name)).toEqual(["ada", "grace", "linus", "updated", "extra"]);
		rmSync(join(data, "sub", "c.csv"));
		const fourth = await kind().read(cfg, { limit: 100, cursor: third.cursor, incremental: true });
		expect(fourth.rows.map((r) => r.name)).toEqual(["ada", "grace", "linus"]);
	});

	test("rejects an unknown host key and requires a host key setting", async () => {
		const other = readFileSync(join(work, "user.pub"), "utf8").trim().split(" ").slice(0, 2).join(" ");
		await expect(kind().test(resolved({ hostKey: other, path: data }))).rejects.toThrow();
		const { hostKey: _omit, ...noKey } = base();
		await expect(kind().test(resolveConfig(kind(), noKey))).rejects.toThrow("hostKey");
		expect(await kind().test(resolveConfig(kind(), { ...noKey, trustUnknownHost: true, path: data }))).toBe("connected");
	});

	test("missing paths and denied keys fail with a readable error", async () => {
		await expect(kind().explore(resolved(), join(data, "nope"))).rejects.toThrow();
		await expect(
			kind().test(
				resolveConfig(kind(), { ...base(), privateKey: "env:FAMILY_SFTP_OTHER_KEY" }),
			),
		).rejects.toThrow();
	});
});

test("sftp requires a private key and never runs without one", async () => {
	await expect(kind().test({ host: "127.0.0.1", username: "x", hostKey: "ssh-ed25519 AAAA" })).rejects.toThrow(
		"privateKey",
	);
});
