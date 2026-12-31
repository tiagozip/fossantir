import { expect, test } from "bun:test";
import { putCredential } from "../lib/credentials";
import { fallbackUser, userContext } from "../lib/current-user";
import service from "../services/magritte-coordinator";

const call = async (method: string, path: string, payload?: unknown) => {
	const url = new URL(`http://localhost/magritte-coordinator/api${path}`);
	const response = await service.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => payload });
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return { status: response.status, data: await response.json() };
};

const plain = (id: string) => call("POST", `/source-store/source/${id}/v2/getSourceConfigWithPlaintextSecretValues`, {});

test("a signed-in user cannot read server secrets through source plaintext resolution", async () => {
	const user = { ...fallbackUser, id: `src-user-${crypto.randomUUID()}`, isAdmin: false, roles: [] };
	const other = `ri-other-secret-${crypto.randomUUID()}`;
	await putCredential("connection", other, "someone-elses-password");
	await putCredential("oauth2-grant", other, "grant-token");
	process.env.SEC_SVC_01_SECRET = "server-env-secret";
	const source = {
		type: "postgres",
		fromEnv: "env:SEC_SVC_01_SECRET",
		fromPg: "env:FOSSANTIR_PG",
		fromFile: "file:anything",
		foreign: `cred:connection/${other}`,
		grant: `cred:oauth2-grant/${other}`,
	};
	await expect(userContext.run(user, () => call("POST", "/source-store/source/v2", { name: "probe", source }))).rejects.toThrow("secret-ref:read");
	const sourceId = await userContext.run(user, async () => (await call("POST", "/source-store/source/v2", { name: "probe", source: { type: "postgres" } })).data as string);
	expect((await call("PUT", `/source-store/source/${sourceId}/config`, { source })).status).toBe(200);
	try {
		const result = await userContext.run(user, () => plain(sourceId));
		expect(result.status).toBe(403);
		expect(JSON.stringify(result.data)).not.toContain("server-env-secret");
		expect(JSON.stringify(result.data)).not.toContain("someone-elses-password");
		expect(JSON.stringify(result.data)).not.toContain("grant-token");
	} finally {
		await call("DELETE", `/source-store/source/${sourceId}`);
	}
});

test("the creator resolves a named credential they own", async () => {
	const user = { ...fallbackUser, id: `src-owner-${crypto.randomUUID()}`, isAdmin: false, roles: [] };
	const sourceId = await userContext.run(user, async () => {
		const credentialId = (await call("POST", "/named-credentials", { name: "mine", credential: { secrets: { value: "my-own-secret" } } })).data as string;
		return (await call("POST", "/source-store/source/v2", { name: "own", source: { type: "postgres", password: `cred:magritte-credential/${credentialId}` } })).data as string;
	});
	try {
		const result = await userContext.run(user, () => plain(sourceId));
		expect(result.status).toBe(200);
		expect(result.data.source.password).toBe("my-own-secret");
	} finally {
		await call("DELETE", `/source-store/source/${sourceId}`);
	}
});

test("an admin still resolves every reference form", async () => {
	process.env.SEC_SVC_01_ADMIN = "admin-env-secret";
	const sourceId = (await call("POST", "/source-store/source/v2", { name: "adm", source: { type: "postgres", password: "env:SEC_SVC_01_ADMIN" } })).data as string;
	try {
		expect((await plain(sourceId)).data.source.password).toBe("admin-env-secret");
	} finally {
		await call("DELETE", `/source-store/source/${sourceId}`);
	}
});
