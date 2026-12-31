import { afterAll, describe, expect, test } from "bun:test";
import { type FtpFile, fakeFtp } from "./family-ftp-fake";

process.env.FOSSANTIR_CONNECTOR_ALLOW_PRIVATE = "1";

await import("../lib/family/kinds");
const { familyKind, resolveConfig } = await import("../lib/family/core");

const kind = () => {
	const k = familyKind("ftp");
	if (!k) throw new Error("missing ftp");
	return k;
};

const files = new Map<string, FtpFile>([
	["in/a.csv", { body: "id,name\n1,ada\n", modify: "20260101100000" }],
	["in/b.csv", { body: "id,name\n2,grace\n", modify: "20260101100000" }],
	["in/deep/c.csv", { body: "id,name\n3,linus\n", modify: "20260101100000" }],
	["top.json", { body: '[{"id":7}]', modify: "20260101100000" }],
]);

process.env.FAMILY_FTP_PASSWORD = "pw-1234";

const run = (config: Record<string, unknown>, input = { limit: 100, cursor: null as unknown, incremental: false }) =>
	kind().read(resolveConfig(kind(), config), input);

describe("ftp", () => {
	const server = fakeFtp(files, { user: "tester", password: "pw-1234" });
	afterAll(() => server.stop());
	const base = () => ({
		host: "127.0.0.1",
		port: server.port,
		username: "tester",
		password: "env:FAMILY_FTP_PASSWORD",
	});

	test("logs in, lists with mlsd and reads sizes", async () => {
		expect(await kind().test(resolveConfig(kind(), base()))).toBe("connected");
		const root = await kind().explore(resolveConfig(kind(), base()), "");
		expect(root.map((e) => [e.name, e.kind])).toEqual([
			["in", "directory"],
			["top.json", "file"],
		]);
		const inner = await kind().explore(resolveConfig(kind(), base()), "in");
		expect(inner.find((e) => e.name === "a.csv")).toMatchObject({
			path: "in/a.csv",
			size: 14,
			modifiedAt: "2026-01-01T10:00:00Z",
		});
	});

	test("reads a file, a folder recursively and filters by pattern", async () => {
		expect((await run({ ...base(), path: "top.json" })).rows).toEqual([{ id: 7 }]);
		const all = await run({ ...base(), path: "in", pattern: "*.csv" });
		expect(all.rows.map((r) => r.name)).toEqual(["ada", "grace", "linus"]);
	});

	test("rejects a wrong password with a clear error", async () => {
		await expect(
			kind().test({ ...resolveConfig(kind(), base()), password: "bad" }),
		).rejects.toThrow("login failed: 530");
	});

	test("incremental sync only downloads changed files", async () => {
		const cfg = { ...base(), path: "in", pattern: "*.csv", incremental: true };
		const first = await run(cfg, { limit: 100, cursor: null, incremental: true });
		expect(first.rows).toHaveLength(3);
		server.commands.length = 0;
		const second = await run(cfg, { limit: 100, cursor: first.cursor, incremental: true });
		expect(second.rows).toHaveLength(3);
		expect(server.commands.filter((c) => c.startsWith("RETR"))).toEqual([]);
		files.set("in/a.csv", { body: "id,name\n1,ada\n5,more\n", modify: "20260102100000" });
		const third = await run(cfg, { limit: 100, cursor: second.cursor, incremental: true });
		expect(third.rows.map((r) => r.name)).toEqual(["ada", "more", "grace", "linus"]);
		expect(server.commands.filter((c) => c.startsWith("RETR"))).toEqual(["RETR in/a.csv"]);
	});

	test("refuses commands with line breaks", async () => {
		await expect(run({ ...base(), path: "in/a.csv\r\nDELE x" })).rejects.toThrow();
	});
});

describe("ftp without mlsd", () => {
	const server = fakeFtp(files, { mlsd: false });
	afterAll(() => server.stop());

	test("falls back to unix list output and anonymous login", async () => {
		const config = { host: "127.0.0.1", port: server.port };
		const root = await kind().explore(resolveConfig(kind(), config), "in");
		expect(root.map((e) => [e.name, e.kind])).toEqual([
			["deep", "directory"],
			["a.csv", "file"],
			["b.csv", "file"],
		]);
		expect(server.commands.some((c) => c.startsWith("LIST"))).toBe(true);
	});
});
