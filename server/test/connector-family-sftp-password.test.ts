import { describe, expect, test } from "bun:test";
import { familyKind, resolveConfig } from "../lib/family/core";
import "../lib/family/kinds";

process.env.FOSSANTIR_CONNECTOR_ALLOW_PRIVATE = "1";

const port = process.env.FOSSANTIR_TEST_SFTP_PASSWORD_PORT;
const live = port && Bun.which("ssh") ? describe : describe.skip;

const kind = () => {
	const k = familyKind("sftp");
	if (!k) throw new Error("sftp family kind missing");
	return k;
};

live("sftp password login against a real openssh server", () => {
	const config = (password: string, extra: Record<string, unknown> = {}) => {
		const name = `FAMILY_SFTP_PW_${password.length}`;
		process.env[name] = password;
		return resolveConfig(kind(), {
			host: "127.0.0.1",
			port: Number(port),
			username: "u",
			password: `env:${name}`,
			trustUnknownHost: true,
			path: "in",
			pattern: "*.csv",
			...extra,
		});
	};

	test("logs in with a password and reads a csv", async () => {
		expect(await kind().test(config("pw"))).toBe("connected");
		const out = await kind().read(config("pw"), {
			limit: 10,
			cursor: null,
			incremental: false,
		});
		expect(out.rows).toEqual([
			{ id: "1", name: "ada" },
			{ id: "2", name: "grace" },
		]);
	});

	test("a wrong password fails without echoing it", async () => {
		const error = await kind()
			.test(config("not-the-password"))
			.then(
				() => "",
				(e: Error) => e.message,
			);
		expect(error).toContain("Permission denied");
		expect(error).not.toContain("not-the-password");
	});
});

test("sftp needs a key or a password", async () => {
	await expect(
		kind().test({
			host: "127.0.0.1",
			username: "u",
			trustUnknownHost: true,
		}),
	).rejects.toThrow("config.privateKey or config.password");
});
