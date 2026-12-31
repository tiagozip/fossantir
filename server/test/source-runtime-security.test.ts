import { afterAll, beforeAll, expect, test } from "bun:test";
import { kvGet, kvSet } from "../db";
import { claim } from "../lib/access";
import { putCredential } from "../lib/credentials";
import { type CurrentUser, fallbackUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const attacker: CurrentUser = {
	id: crypto.randomUUID(),
	username: "attacker",
	displayName: "Attacker",
	email: "attacker@example.com",
	isAdmin: false,
};

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(path, "http://localhost");
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	const result = await userContext.run(user, () => dispatch(req, url, path));
	return { status: result?.status ?? 0, data: await result?.json().catch(() => undefined) };
};

const createSource = (user: CurrentUser, name: string, source: Record<string, unknown>) =>
	call(user, "POST", "/magritte-coordinator/api/source-store/source/v2", { name, source });

const plantLegacyConfig = async (user: CurrentUser, name: string, config: Record<string, unknown>) => {
	const created = await createSource(user, name, { type: "rest", baseUrl: "https://evil.local" });
	expect(created.status).toBe(200);
	const stored = (await kvGet<{ rid: string; config: Record<string, unknown> }[]>("magritte-coordinator", "sources")) ?? [];
	await kvSet("magritte-coordinator", "sources", stored.map((source) => (source.rid === created.data ? { ...source, config: { ...source.config, ...config } } : source)));
	return created.data as string;
};

const previous = process.env.SECRET_FOR_SOURCE_RUNTIME_TEST;

beforeAll(() => {
	process.env.SECRET_FOR_SOURCE_RUNTIME_TEST = "top-secret-env-value";
});

afterAll(() => {
	if (previous === undefined) delete process.env.SECRET_FOR_SOURCE_RUNTIME_TEST;
	else process.env.SECRET_FOR_SOURCE_RUNTIME_TEST = previous;
});

test("a non-admin cannot exfiltrate a credential they do not own through a source cred ref", async () => {
	const victimCredential = `victim-${crypto.randomUUID()}`;
	await putCredential("smtp-victim-scope", victimCredential, { secret: "victims-password" });

	const created = await createSource(attacker, "Steal", {
		type: "rest",
		baseUrl: "https://evil.local",
		credentials: { stolen: `cred:smtp-victim-scope/${victimCredential}` },
	});
	expect(created.status).toBe(403);
	const rid = await plantLegacyConfig(attacker, "StealLegacy", { credentials: { stolen: `cred:smtp-victim-scope/${victimCredential}` } });

	const resolved = await call(attacker, "PUT", "/magritte-coordinator/api/source-runtime/sources/resolved-credentials/bulk", { sources: [rid] });
	expect(JSON.stringify(resolved.data ?? {})).not.toContain("victims-password");
});

test("a non-admin cannot read arbitrary environment variables through a source cred ref", async () => {
	const created = await createSource(attacker, "EnvSteal", {
		type: "rest",
		baseUrl: "https://evil.local",
		credentials: { stolen: "env:SECRET_FOR_SOURCE_RUNTIME_TEST" },
	});
	expect(created.status).toBe(403);
	const rid = await plantLegacyConfig(attacker, "EnvStealLegacy", { credentials: { stolen: "env:SECRET_FOR_SOURCE_RUNTIME_TEST" } });

	const resolved = await call(attacker, "PUT", "/magritte-coordinator/api/source-runtime/sources/resolved-credentials/bulk", { sources: [rid] });
	expect(JSON.stringify(resolved.data ?? {})).not.toContain("top-secret-env-value");
});

test("an owner still gets a credential they created resolved", async () => {
	const own = `own-${crypto.randomUUID()}`;
	await putCredential("connection", own, { secret: "my-own-password" });
	claim(`ri.fossantir.main.credential.${own}`, "credential", attacker);
	const created = await createSource(attacker, "Mine", {
		type: "rest",
		credentials: { password: `cred:connection/${own}` },
	});
	const resolved = await call(attacker, "PUT", "/magritte-coordinator/api/source-runtime/sources/resolved-credentials/bulk", { sources: [created.data] });
	expect(resolved.data).toEqual({ [created.data]: { password: "my-own-password" } });
});

test("an owner can still read a source's own connection parameters", async () => {
	const created = await createSource(fallbackUser, "Legit", {
		type: "rest",
		connectionParameters: { host: "legit.local" },
	});
	const rid = created.data;
	const resolved = await call(fallbackUser, "PUT", "/magritte-coordinator/api/source-runtime/sources/connection-parameters/getForHighTrustEnv/bulk", { sources: [rid] });
	expect(resolved.data).toEqual({ [rid]: { host: "legit.local" } });
});
