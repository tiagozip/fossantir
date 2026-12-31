import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { kvGet, kvSet, pg } from "../db";
import { getUser, listUsers, operationsForOrganizationRoles, signingKey } from "../lib/accounts";
import { conflict, endpointNotFound, invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { canManagePrincipalRoles, currentUser } from "../lib/current-user";
import { base32Decode, base32Encode, generateSecret, matchTotp, otpauthUri } from "../lib/totp";
import { type Ctx, json, type Service } from "../router";

const prefix = "/twofamanager/api";
const NS = "twofamanager";
const ISSUER = "fossantir";
const ADMIN_OPERATION = "twofamanager:administer-user";
const RECOVERY_CODES = 10;
const MAX_FAILURES = 5;
const LOCK_MS = 15 * 60 * 1000;
const SEARCH_LIMIT = 50;

type Enrollment = {
	secret: string;
	enrolledAt: string | null;
	lastStep: number;
	recovery: string[];
	failures: number;
	lockedUntil: number;
};

type Verdict =
	| { outcome: "valid"; record: Enrollment; method: "totp" | "recovery" }
	| { outcome: "invalid" | "blocked"; record: Enrollment };

let queue: Promise<unknown> = Promise.resolve();
const serialized = <T>(task: () => Promise<T>) => {
	const run = queue.then(task);
	queue = run.catch(() => undefined);
	return run;
};

const readRecord = (userId: string) => kvGet<Enrollment>(NS, userId);
const writeRecord = (userId: string, record: Enrollment) => kvSet(NS, userId, record);
const dropRecord = (userId: string) => pg`delete from kv where namespace = ${NS} and key = ${userId}`;

const sealingKey = async () => createHash("sha256").update(`${NS}:${await signingKey()}`).digest();

const sealSecret = async (plain: string) => {
	const iv = randomBytes(12);
	const cipher = createCipheriv("aes-256-gcm", await sealingKey(), iv);
	const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
	return [iv, cipher.getAuthTag(), body].map((part) => part.toString("base64url")).join(".");
};

const unsealSecret = async (sealed: string) => {
	const [iv, tag, body] = sealed.split(".").map((part) => Buffer.from(part, "base64url"));
	const decipher = createDecipheriv("aes-256-gcm", await sealingKey(), iv);
	decipher.setAuthTag(tag);
	return Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8");
};

const normalizeRecovery = (code: string) => code.replace(/[\s-]/g, "").toUpperCase();
const recoveryHash = (code: string) => createHash("sha256").update(normalizeRecovery(code)).digest("hex");

const newRecoveryCodes = () =>
	Array.from({ length: RECOVERY_CODES }, () => {
		const raw = base32Encode(randomBytes(5));
		return `${raw.slice(0, 4)}-${raw.slice(4)}`;
	});

const isLocked = (record: Enrollment) => record.lockedUntil > Date.now();

const statusOf = (record?: Enrollment) => ({
	enrolled: Boolean(record?.enrolledAt),
	pending: Boolean(record && !record.enrolledAt),
	recoveryCodesRemaining: record?.enrolledAt ? record.recovery.length : 0,
	blocked: Boolean(record && isLocked(record)),
});

const verifyCode = async (userId: string, record: Enrollment, code: string): Promise<Verdict> => {
	if (isLocked(record)) return { outcome: "blocked", record };
	const secret = base32Decode(await unsealSecret(record.secret));
	const step = matchTotp(secret, normalizeRecovery(code), { after: record.lastStep });
	const hash = recoveryHash(code);
	const recoveryUsed = step === undefined && record.recovery.includes(hash);
	if (step === undefined && !recoveryUsed) {
		const failures = record.failures + 1;
		const locked = failures >= MAX_FAILURES;
		const next: Enrollment = {
			...record,
			failures: locked ? 0 : failures,
			lockedUntil: locked ? Date.now() + LOCK_MS : record.lockedUntil,
		};
		await writeRecord(userId, next);
		return { outcome: "invalid", record: next };
	}
	const next: Enrollment = {
		...record,
		lastStep: step ?? record.lastStep,
		recovery: recoveryUsed ? record.recovery.filter((h) => h !== hash) : record.recovery,
		failures: 0,
		lockedUntil: 0,
	};
	await writeRecord(userId, next);
	return { outcome: "valid", record: next, method: step === undefined ? "recovery" : "totp" };
};

const invalidCode = () => invalidArgument("TwoFactorManager:InvalidCode");
const blocked = () => permissionDenied("TwoFactorManager:Blocked");
const notEnrolled = () => resourceNotFound("TwoFactorManager:NotEnrolled");

export class TwoFactorError extends Error {
	constructor(
		readonly reason: "AlreadyEnrolled" | "NoPendingEnrollment" | "Blocked" | "InvalidCode" | "NotEnrolled",
	) {
		super(reason);
	}
}

export const beginTwoFactor = (userId: string, username: string) =>
	serialized(async () => {
		const existing = await readRecord(userId);
		if (existing?.enrolledAt) throw new TwoFactorError("AlreadyEnrolled");
		const secret = generateSecret();
		await writeRecord(userId, {
			secret: await sealSecret(secret),
			enrolledAt: null,
			lastStep: -1,
			recovery: [],
			failures: existing?.failures ?? 0,
			lockedUntil: existing?.lockedUntil ?? 0,
		});
		return {
			secret,
			otpauthUri: otpauthUri({ issuer: ISSUER, account: username, secret }),
			issuer: ISSUER,
			digits: 6,
			periodSeconds: 30,
		};
	});

export const finishTwoFactor = (userId: string, code: string) =>
	serialized(async () => {
		const record = await readRecord(userId);
		if (!record) throw new TwoFactorError("NoPendingEnrollment");
		if (record.enrolledAt) throw new TwoFactorError("AlreadyEnrolled");
		const verdict = await verifyCode(userId, record, code);
		if (verdict.outcome === "blocked") throw new TwoFactorError("Blocked");
		if (verdict.outcome === "invalid") throw new TwoFactorError("InvalidCode");
		const recoveryCodes = newRecoveryCodes();
		await writeRecord(userId, {
			...verdict.record,
			enrolledAt: new Date().toISOString(),
			recovery: recoveryCodes.map((item) => recoveryHash(item)),
		});
		return recoveryCodes;
	});

export const twoFactorStatus = async (userId: string) => statusOf(await readRecord(userId));

export const checkTwoFactor = (userId: string, code: string) =>
	serialized(async () => {
		const record = await readRecord(userId);
		if (!record?.enrolledAt) return "NotEnrolled" as const;
		const verdict = await verifyCode(userId, record, code);
		return verdict.outcome;
	});

export const newTwoFactorRecovery = (userId: string, code: string) =>
	serialized(async () => {
		const record = await readRecord(userId);
		if (!record?.enrolledAt) throw new TwoFactorError("NotEnrolled");
		const verdict = await verifyCode(userId, record, code);
		if (verdict.outcome === "blocked") throw new TwoFactorError("Blocked");
		if (verdict.outcome === "invalid") throw new TwoFactorError("InvalidCode");
		const recoveryCodes = newRecoveryCodes();
		await writeRecord(userId, { ...verdict.record, recovery: recoveryCodes.map((item) => recoveryHash(item)) });
		return recoveryCodes;
	});

export const resetTwoFactor = (userId: string) => serialized(() => dropRecord(userId));

const asConjure = async (run: () => Promise<Response>) => {
	try {
		return await run();
	} catch (e) {
		if (!(e instanceof TwoFactorError)) throw e;
		if (e.reason === "AlreadyEnrolled") return conflict("TwoFactorManager:AlreadyEnrolled");
		if (e.reason === "NoPendingEnrollment") return resourceNotFound("TwoFactorManager:NoPendingEnrollment");
		if (e.reason === "Blocked") return blocked();
		return invalidCode();
	}
};

const startEnrollment = (userId: string, username: string) =>
	asConjure(async () => json(await beginTwoFactor(userId, username)));

const confirmEnrollment = (userId: string, code: string) =>
	asConjure(async () => json({ recoveryCodes: await finishTwoFactor(userId, code) }));

const guarded = (
	userId: string,
	code: string,
	action: (verdict: Extract<Verdict, { outcome: "valid" }>) => Promise<Response>,
) =>
	serialized(async () => {
		const record = await readRecord(userId);
		if (!record?.enrolledAt) return notEnrolled();
		const verdict = await verifyCode(userId, record, code);
		if (verdict.outcome === "blocked") return blocked();
		if (verdict.outcome === "invalid") return invalidCode();
		return action(verdict);
	});

const withCode = async (ctx: Ctx, run: (code: string) => Promise<Response>) => {
	const body = await ctx.body();
	const code = typeof body?.code === "string" ? body.code.trim() : "";
	return code ? run(code) : invalidCode();
};

const canAdminister = () => {
	const user = currentUser();
	return user.isAdmin || operationsForOrganizationRoles(user.roles ?? []).includes(ADMIN_OPERATION);
};

const searchUsers = async (term: string) => {
	const needle = term.toLowerCase();
	const matches = (await listUsers())
		.filter((user) => user.username.toLowerCase().includes(needle))
		.slice(0, SEARCH_LIMIT);
	return Promise.all(
		matches.map(async (user) => ({
			userId: user.id,
			username: user.username,
			displayName: user.displayName,
			...statusOf(await readRecord(user.id)),
		})),
	);
};

const resetUser = (userId: string) =>
	serialized(async () => {
		await dropRecord(userId);
		return json({});
	});

const unblockUser = (userId: string) =>
	serialized(async () => {
		const record = await readRecord(userId);
		if (record) await writeRecord(userId, { ...record, failures: 0, lockedUntil: 0 });
		return json({});
	});

const safeDecode = (value: string) => {
	try {
		return decodeURIComponent(value);
	} catch {
		return value;
	}
};

const adminRoute = async (ctx: Ctx, rest: string) => {
	const search = rest.match(/^\/admin\/search\/([^/]+)$/);
	const action = rest.match(/^\/admin\/(reset|unblock)\/([^/]+)$/);
	if (!search && !action) return undefined;
	if (!canAdminister()) return permissionDenied("TwoFactorManager:NotAuthorized");
	if (search && ctx.method === "GET") return json(await searchUsers(safeDecode(search[1])));
	if (action && ctx.method === "POST") {
		const userId = safeDecode(action[2]);
		const target = await getUser(userId);
		if (target && !canManagePrincipalRoles(target.roles)) return permissionDenied("TwoFactorManager:NotAuthorized");
		return action[1] === "reset" ? resetUser(userId) : unblockUser(userId);
	}
	return undefined;
};

const sessionOnlyRoutes = new Set([
	"/enrollment/start",
	"/enrollment/confirm",
	"/verify",
	"/disable",
	"/recovery-codes/regenerate",
]);

const route = async (ctx: Ctx, rest: string) => {
	const admin = await adminRoute(ctx, rest);
	if (admin) return admin;
	const user = currentUser();
	if (ctx.method === "POST" && sessionOnlyRoutes.has(rest) && user.tokenId)
		return permissionDenied("TwoFactorManager:SessionRequired");
	if (ctx.method === "GET" && rest === "/status") return json(statusOf(await readRecord(user.id)));
	if (ctx.method === "POST" && rest === "/enrollment/start") return startEnrollment(user.id, user.username);
	if (ctx.method === "POST" && rest === "/enrollment/confirm") {
		return withCode(ctx, (code) => confirmEnrollment(user.id, code));
	}
	if (ctx.method === "POST" && rest === "/verify") {
		return withCode(ctx, (code) =>
			guarded(user.id, code, (verdict) =>
				json({
					valid: true,
					method: verdict.method,
					recoveryCodesRemaining: verdict.record.recovery.length,
				}),
			),
		);
	}
	if (ctx.method === "POST" && rest === "/disable") {
		return withCode(ctx, (code) =>
			guarded(user.id, code, async () => {
				await dropRecord(user.id);
				return json({ enabled: false });
			}),
		);
	}
	if (ctx.method === "POST" && rest === "/recovery-codes/regenerate") {
		return withCode(ctx, (code) =>
			guarded(user.id, code, async (verdict) => {
				const recoveryCodes = newRecoveryCodes();
				await writeRecord(user.id, {
					...verdict.record,
					recovery: recoveryCodes.map((item) => recoveryHash(item)),
				});
				return json({ recoveryCodes });
			}),
		);
	}
	return undefined;
};

export default {
	name: "twofamanagerApi",
	prefix,
	async handle(ctx: Ctx) {
		if (ctx.path !== prefix && !ctx.path.startsWith(`${prefix}/`)) return undefined;
		if (ctx.method === "GET" && (ctx.path === prefix || ctx.path === `${prefix}/`))
			return json({ values: [], nextPageToken: null });
		const handled = await route(ctx, ctx.path.slice(prefix.length));
		return handled ?? endpointNotFound("TwoFactorManagerService", ctx.method, ctx.path);
	},
} satisfies Service;
