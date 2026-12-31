import { expect, test } from "bun:test";
import { fallbackUser, userContext } from "../lib/current-user";
import aiFde from "../services/ai-fde";

const base = "/ai-fde/api/application/configs/custom/appconfig-tiles2-mt-config";
const call = async (method: string, path: string, input: unknown = {}) => {
	const url = new URL(path, "http://localhost");
	const response = await aiFde.handle({ path: url.pathname, url, method, req: new Request(url, { method }), body: async () => input });
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};
const asUser = <T>(fn: () => Promise<T>) => userContext.run({ ...fallbackUser, isAdmin: false }, fn);

const secrets = ["basic-pass-s3cret", "oauth-secret-s3cret", "bearer-s3cret", "aws-secret-s3cret", "pk-s3cret"];

test("tile source credentials are not readable by ordinary users", async () => {
	const id = `ri.appconfig..tiles2.test.${crypto.randomUUID()}`;
	const scope = { type: "namespace", namespace: `tiles-${crypto.randomUUID()}` };
	const content = {
		sources: [{ id: "one", title: "Public title" }],
		authProfiles: {
			basic: { type: "basicAuth", basicAuth: { username: "svc", password: secrets[0] } },
			oauth: { type: "oauth", oauth: { url: "https://idp.example", clientId: "cid", clientSecret: secrets[1] } },
			fixed: { type: "fixed", fixed: { query: {}, headers: {}, bearerToken: secrets[2] } },
		},
		s3Clients: { main: { region: "us-east-1", credentialProvider: { type: "staticCreds", staticCreds: { accessKeyId: "AKIA", secretAccessKey: secrets[3] } } } },
		certificates: { privateKey: secrets[4], certificates: [] },
	};
	const written = await call("PUT", `${base}/write`, { scope, intent: { updateDocument: id }, writePayload: { content, metadata: {} } });
	expect(written.status).toBe(200);
	const version = (await written.json()).history.version;

	const adminView = await (await call("PUT", `${base}/document/load`, { scope, documentId: id })).text();
	for (const secret of secrets) expect(adminView).toContain(secret);

	const reads = await asUser(async () => [
		await (await call("PUT", `${base}/document/load`, { scope, documentId: id })).text(),
		await (await call("PUT", `${base}/document/full`, { scope })).text(),
		await (await call("GET", `${base}/document/${id}`)).text(),
		await (await call("GET", `${base}/document/${id}/${version}`)).text(),
	]);
	for (const text of reads) {
		for (const secret of secrets) expect(text).not.toContain(secret);
	}
	expect(reads[0]).toContain("Public title");
	expect(reads[0]).toContain("svc");
});
