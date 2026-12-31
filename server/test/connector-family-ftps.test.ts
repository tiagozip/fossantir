import { describe, expect, test } from "bun:test";
import { familyKind } from "../lib/family/core";
import "../lib/family/kinds";

const modes = [
	{ tls: "explicit", port: process.env.FOSSANTIR_TEST_FTPS_EXPLICIT_PORT },
	{ tls: "implicit", port: process.env.FOSSANTIR_TEST_FTPS_IMPLICIT_PORT },
];

for (const mode of modes) {
	const live = mode.port ? describe : describe.skip;
	live(`ftp over ${mode.tls} tls`, () => {
		const config = (extra: Record<string, unknown> = {}) => ({
			host: "127.0.0.1",
			port: Number(mode.port),
			username: "u",
			password: "pw",
			tls: mode.tls,
			verifyCertificate: false,
			path: "in",
			pattern: "*.csv",
			...extra,
		});
		const kind = () => {
			const k = familyKind("ftp");
			if (!k) throw new Error("ftp family kind missing");
			return k;
		};

		test("lists and reads a csv over a protected data channel", async () => {
			expect(await kind().test(config())).toBe("connected");
			const entries = await kind().explore(config(), "in");
			expect(entries.map((e) => e.name)).toContain("a.csv");
			const out = await kind().read(config(), {
				limit: 10,
				cursor: null,
				incremental: false,
			});
			expect(out.rows.map((r) => r.name)).toEqual(["first", "second"]);
		});

		test("refuses an untrusted certificate when verification is on", async () => {
			await expect(
				kind().test(config({ verifyCertificate: true })),
			).rejects.toThrow();
		});

		test("rejects a plain login against a tls only server", async () => {
			await expect(kind().test(config({ tls: "none", timeoutMs: 1500 }))).rejects.toThrow();
		});
	});
}

test("ftp rejects an unknown tls mode", async () => {
	await expect(
		familyKind("ftp")?.test({ host: "127.0.0.1", tls: "bogus" }),
	).rejects.toThrow("config.tls");
});
