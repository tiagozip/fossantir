import { describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { asCurrent, createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { base32Decode, base32Encode, hotp, matchTotp, otpauthUri, stepAt } from "../lib/totp";
import twofa from "../services/twofamanager";

const rfcSecret = new TextEncoder().encode("12345678901234567890");

const vectors: Array<[number, string]> = [
	[59, "94287082"],
	[1111111109, "07081804"],
	[1111111111, "14050471"],
	[1234567890, "89005924"],
	[2000000000, "69279037"],
	[20000000000, "65353130"],
];

for (const [seconds, expected] of vectors) {
	test(`RFC 6238 SHA1 8-digit vector at T=${seconds}`, () => {
		expect(hotp(rfcSecret, stepAt(seconds * 1000), 8)).toBe(expected);
	});
}

test("base32 matches RFC 4648 and round trips", () => {
	expect(base32Encode(new TextEncoder().encode("foobar"))).toBe("MZXW6YTBOI");
	const bytes = new Uint8Array([0, 1, 2, 250, 251, 252, 253, 254, 255]);
	expect(Array.from(base32Decode(base32Encode(bytes)))).toEqual(Array.from(bytes));
	expect(Array.from(base32Decode("mzxw 6ytb oi=="))).toEqual(Array.from(new TextEncoder().encode("foobar")));
});

test("base32 decode rejects characters outside the alphabet", () => {
	expect(() => base32Decode("MZXW1")).toThrow();
});

test("matchTotp accepts one step either side and nothing further", () => {
	const now = 1_700_000_000_000;
	const current = stepAt(now);
	expect(matchTotp(rfcSecret, hotp(rfcSecret, current - 1), { now })).toBe(current - 1);
	expect(matchTotp(rfcSecret, hotp(rfcSecret, current + 1), { now })).toBe(current + 1);
	expect(matchTotp(rfcSecret, hotp(rfcSecret, current + 2), { now })).toBeUndefined();
	expect(matchTotp(rfcSecret, hotp(rfcSecret, current - 2), { now })).toBeUndefined();
});

test("matchTotp rejects a code whose step was already used", () => {
	const now = 1_700_000_000_000;
	const current = stepAt(now);
	expect(matchTotp(rfcSecret, hotp(rfcSecret, current), { now, after: current })).toBeUndefined();
	expect(matchTotp(rfcSecret, hotp(rfcSecret, current + 1), { now, after: current })).toBe(current + 1);
});

test("matchTotp rejects malformed codes", () => {
	const now = 1_700_000_000_000;
	expect(matchTotp(rfcSecret, "12345", { now })).toBeUndefined();
	expect(matchTotp(rfcSecret, "abcdef", { now })).toBeUndefined();
});

test("otpauth uri carries the secret, issuer and TOTP parameters", () => {
	const uri = otpauthUri({ issuer: "fossantir", account: "ada lovelace", secret: "JBSWY3DP" });
	expect(uri).toBe(
		"otpauth://totp/fossantir%3Aada%20lovelace?secret=JBSWY3DP&issuer=fossantir&algorithm=SHA1&digits=6&period=30",
	);
});

const call = (user: CurrentUser, method: string, path: string, body: unknown = {}) =>
	userContext.run(user, async () => {
		const response = await twofa.handle({
			req: new Request(`http://localhost${path}`, { method }),
			url: new URL(`http://localhost${path}`),
			path,
			method,
			body: async () => body,
		});
		if (!response) throw new Error(`no handler for ${method} ${path}`);
		return response;
	});

const newUser = async (isAdmin = false) =>
	asCurrent(await createUser({ username: `tfa-${randomUUID().slice(0, 12)}`, isAdmin }));

const codeFor = (secret: string, step = stepAt(Date.now())) => hotp(base32Decode(secret), step);

const enroll = async (user: CurrentUser) => {
	const started = await call(user, "POST", "/twofamanager/api/enrollment/start");
	expect(started.status).toBe(200);
	const { secret } = (await started.json()) as { secret: string };
	const confirmed = await call(user, "POST", "/twofamanager/api/enrollment/confirm", { code: codeFor(secret) });
	expect(confirmed.status).toBe(200);
	const { recoveryCodes } = (await confirmed.json()) as { recoveryCodes: string[] };
	return { secret, recoveryCodes };
};

describe("twofamanager service", () => {
	test("enrollment start returns a secret and otpauth uri before confirmation", async () => {
		const user = await newUser();
		const res = await call(user, "POST", "/twofamanager/api/enrollment/start");
		const body = (await res.json()) as { secret: string; otpauthUri: string };
		expect(res.status).toBe(200);
		expect(base32Decode(body.secret).length).toBe(20);
		expect(body.otpauthUri).toContain(`secret=${body.secret}`);
		const status = (await (await call(user, "GET", "/twofamanager/api/status")).json()) as Record<string, unknown>;
		expect(status).toEqual({ enrolled: false, pending: true, recoveryCodesRemaining: 0, blocked: false });
	});

	test("a wrong code cannot confirm enrollment", async () => {
		const user = await newUser();
		const { secret } = (await (await call(user, "POST", "/twofamanager/api/enrollment/start")).json()) as {
			secret: string;
		};
		const wrong = (Number(codeFor(secret)) + 1) % 1_000_000;
		const res = await call(user, "POST", "/twofamanager/api/enrollment/confirm", {
			code: String(wrong).padStart(6, "0"),
		});
		expect(res.status).toBe(400);
	});

	test("enroll, confirm, verify and replay rejection", async () => {
		const user = await newUser();
		const { secret, recoveryCodes } = await enroll(user);
		expect(recoveryCodes).toHaveLength(10);
		expect(new Set(recoveryCodes).size).toBe(10);

		const status = (await (await call(user, "GET", "/twofamanager/api/status")).json()) as Record<string, unknown>;
		expect(status).toEqual({ enrolled: true, pending: false, recoveryCodesRemaining: 10, blocked: false });

		const again = await call(user, "POST", "/twofamanager/api/enrollment/start");
		expect(again.status).toBe(409);

		const next = stepAt(Date.now()) + 1;
		const verified = await call(user, "POST", "/twofamanager/api/verify", { code: codeFor(secret, next) });
		expect(verified.status).toBe(200);
		expect(await verified.json()).toEqual({ valid: true, method: "totp", recoveryCodesRemaining: 10 });

		const replay = await call(user, "POST", "/twofamanager/api/verify", { code: codeFor(secret, next) });
		expect(replay.status).toBe(400);
	});

	test("recovery codes are single use", async () => {
		const user = await newUser();
		const { recoveryCodes } = await enroll(user);
		const first = await call(user, "POST", "/twofamanager/api/verify", { code: recoveryCodes[0] });
		expect(first.status).toBe(200);
		expect(await first.json()).toEqual({ valid: true, method: "recovery", recoveryCodesRemaining: 9 });
		const reuse = await call(user, "POST", "/twofamanager/api/verify", { code: recoveryCodes[0] });
		expect(reuse.status).toBe(400);
		const lowercase = await call(user, "POST", "/twofamanager/api/verify", {
			code: recoveryCodes[1].replace("-", "").toLowerCase(),
		});
		expect(await lowercase.json()).toMatchObject({ valid: true, method: "recovery", recoveryCodesRemaining: 8 });
	});

	test("disable needs a valid code and removes the enrollment", async () => {
		const user = await newUser();
		const { recoveryCodes } = await enroll(user);
		const bad = await call(user, "POST", "/twofamanager/api/disable", { code: "000000" });
		expect(bad.status).toBe(400);
		const disabled = await call(user, "POST", "/twofamanager/api/disable", { code: recoveryCodes[2] });
		expect(disabled.status).toBe(200);
		const status = (await (await call(user, "GET", "/twofamanager/api/status")).json()) as Record<string, unknown>;
		expect(status.enrolled).toBe(false);
		const verify = await call(user, "POST", "/twofamanager/api/verify", { code: recoveryCodes[3] });
		expect(verify.status).toBe(404);
	});

	test("regenerating recovery codes invalidates the old set", async () => {
		const user = await newUser();
		const { recoveryCodes } = await enroll(user);
		const regenerated = await call(user, "POST", "/twofamanager/api/recovery-codes/regenerate", {
			code: recoveryCodes[0],
		});
		expect(regenerated.status).toBe(200);
		const body = (await regenerated.json()) as { recoveryCodes: string[] };
		expect(body.recoveryCodes).toHaveLength(10);
		const old = await call(user, "POST", "/twofamanager/api/verify", { code: recoveryCodes[1] });
		expect(old.status).toBe(400);
		const fresh = await call(user, "POST", "/twofamanager/api/verify", { code: body.recoveryCodes[1] });
		expect(fresh.status).toBe(200);
	});

	test("five failed codes block the user until an admin unblocks", async () => {
		const user = await newUser();
		const { recoveryCodes } = await enroll(user);
		for (let attempt = 0; attempt < 5; attempt++) {
			const res = await call(user, "POST", "/twofamanager/api/verify", { code: "ZZZZ-ZZZZ" });
			expect(res.status).toBe(400);
		}
		const blockedRes = await call(user, "POST", "/twofamanager/api/verify", { code: recoveryCodes[0] });
		expect(blockedRes.status).toBe(403);
		expect(((await blockedRes.json()) as { errorName: string }).errorName).toBe("TwoFactorManager:Blocked");

		const admin = await newUser(true);
		const unblocked = await call(admin, "POST", `/twofamanager/api/admin/unblock/${user.id}`);
		expect(unblocked.status).toBe(200);
		const after = await call(user, "POST", "/twofamanager/api/verify", { code: recoveryCodes[0] });
		expect(after.status).toBe(200);
	});

	test("admin search returns matching users with their status", async () => {
		const user = await newUser();
		await enroll(user);
		const admin = await newUser(true);
		const res = await call(admin, "GET", `/twofamanager/api/admin/search/${encodeURIComponent(user.username.toUpperCase())}`);
		expect(res.status).toBe(200);
		const matches = (await res.json()) as Array<{ userId: string; username: string; enrolled: boolean; blocked: boolean }>;
		const found = matches.find((match) => match.userId === user.id);
		expect(found).toMatchObject({ username: user.username, enrolled: true, blocked: false });
		const none = await call(admin, "GET", "/twofamanager/api/admin/search/no-such-user-anywhere-xyz");
		expect(await none.json()).toEqual([]);
	});

	test("admin reset clears enrollment and non admins are refused", async () => {
		const user = await newUser();
		const { recoveryCodes } = await enroll(user);
		const plain = await newUser();
		const denied = await call(plain, "POST", `/twofamanager/api/admin/reset/${user.id}`);
		expect(denied.status).toBe(403);
		const search = await call(plain, "GET", `/twofamanager/api/admin/search/${user.username}`);
		expect(search.status).toBe(403);

		const admin = await newUser(true);
		const reset = await call(admin, "POST", `/twofamanager/api/admin/reset/${user.id}`);
		expect(reset.status).toBe(200);
		const status = (await (await call(user, "GET", "/twofamanager/api/status")).json()) as Record<string, unknown>;
		expect(status).toEqual({ enrolled: false, pending: false, recoveryCodesRemaining: 0, blocked: false });
		const verify = await call(user, "POST", "/twofamanager/api/verify", { code: recoveryCodes[0] });
		expect(verify.status).toBe(404);
	});

	test("unknown paths under the prefix still return the endpoint error", async () => {
		const user = await newUser();
		const res = await call(user, "GET", "/twofamanager/api/nope");
		expect(res.status).toBe(404);
		expect(await res.json()).toMatchObject({
			errorName: "Default:NotFound",
			parameters: { service: "TwoFactorManagerService", method: "GET", path: "/twofamanager/api/nope" },
		});
	});
});
