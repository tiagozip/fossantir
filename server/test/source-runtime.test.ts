import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { getCredential, putCredential } from "../lib/credentials";
import { currentUser, fallbackUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const call = async (method: string, path: string, data?: unknown, status = 200) => {
	const url = new URL(path, "http://localhost");
	const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: data === undefined ? undefined : JSON.stringify(data) });
	const result = await dispatch(req, url, path);
	expect(result?.status).toBe(status);
	return result?.json();
};
const runtime = "/magritte-coordinator/api/source-runtime/sources";
const jobsPath = "/magritte-coordinator/api/source-runtime/sources/connection-parameters/getForJobs/bulk";
const createSource = (name: string, source: Record<string, unknown>) =>
	call("POST", "/magritte-coordinator/api/source-store/source/v2", { name, source });
const grantFor = async (sourceRid: string) => {
	const resolved = await call("POST", "/foundry-container-service/api/internal/sources", { sources: [sourceRid] });
	return resolved.resolvedSources[0].datasetLocator.datasetProperties.credential.oneTimeAccessKeyAndSecretPair;
};

test("job connection parameters need a matching one-time grant and issue an egress proxy token", async () => {
	const first = await createSource("Warehouse", { type: "postgres", host: "db.internal", validNetworkEgressPolicies: ["ri.policy.a"] });
	const second = await createSource("Lake", { type: "s3", bucket: "lake", validNetworkEgressPolicies: ["ri.policy.a", "ri.policy.b"] });
	const pairs = { [first]: await grantFor(first), [second]: await grantFor(second) };
	const swapped = { [first]: pairs[second], [second]: pairs[first] };
	expect((await call("PUT", `${runtime}/connection-parameters/getForJobs/bulk`, { sources: swapped }, 403)).errorCode).toBe("PERMISSION_DENIED");
	const missing = `ri.magritte.main.source.${crypto.randomUUID()}`;
	expect((await call("PUT", `${runtime}/connection-parameters/getForJobs/bulk`, { sources: { [first]: pairs[first], [missing]: pairs[second] } }, 403)).errorCode).toBe("PERMISSION_DENIED");
	const result = await call("PUT", jobsPath, { sources: pairs, generateEgressProxyToken: true });
	expect(result.sourceConnectionParameters[first].host).toBe("db.internal");
	expect(result.sourceConnectionParameters[second].bucket).toBe("lake");
	expect(result.validNetworkEgressPolicies.sort()).toEqual(["ri.policy.a", "ri.policy.b"]);
	const stored = getCredential<{ sourceIds: string[]; trust: string }>("source-runtime-proxy", result.egressProxyToken);
	expect(stored?.sourceIds.sort()).toEqual([first, second].sort());
	expect((await kvGet<{ token: string }>("source-runtime", `${currentUser().id}:jobs`))?.token).toBe(result.egressProxyToken);
	await call("PUT", `${runtime}/connection-parameters/getForJobs/bulk`, { sources: pairs }, 403);
	const unissued = await call("PUT", `${runtime}/connection-parameters/getForJobs/bulk`, { sources: { [first]: await grantFor(first) } });
	expect(unissued.egressProxyToken).toBeNull();
	expect(unissued.validNetworkEgressPolicies).toEqual(["ri.policy.a"]);
	await call("PUT", `${runtime}/connection-parameters/getForJobs/bulk`, { sources: { "ri.magritte.main.source.missing": pairs[first] } }, 403);
	await call("PUT", `${runtime}/connection-parameters/getForJobs/bulk`, {}, 400);
});

test("single job lookup consumes its grant and returns resolved secrets", async () => {
	const secret = `pw-${crypto.randomUUID()}`;
	const credentialId = crypto.randomUUID();
	await putCredential("connection", credentialId, { secret });
	const sourceRid = await createSource("Secured", { type: "postgres", host: "secure.internal", password: `cred:connection/${credentialId}` });
	const pair = await grantFor(sourceRid);
	const wrong = await grantFor(sourceRid);
	await call("POST", `${runtime}/${sourceRid}/connection-parameters/getForJobs`, { accessKey: pair.accessKey, secret: wrong.secret }, 403);
	const params = await call("POST", `/magritte-coordinator/api/source-runtime/sources/${sourceRid}/connection-parameters/getForJobs`, pair);
	expect(params).toMatchObject({ host: "secure.internal", password: secret });
	await call("POST", `${runtime}/${sourceRid}/connection-parameters/getForJobs`, pair, 403);
	await call("POST", `${runtime}/ri.magritte.main.source.missing/connection-parameters/getForJobs`, pair, 404);
});

test("bulk lookups per trust level, proxy tokens and resolved credentials follow the source", async () => {
	const rid = await createSource("Api", { type: "rest", baseUrl: "https://api.local", credentials: { username: "svc", password: "p4ss" } });
	const other = await createSource("Api two", { type: "rest", baseUrl: "https://two.local" });
	for (const path of [
		"/magritte-coordinator/api/source-runtime/sources/connection-parameters/getForHighTrustEnv/bulk",
		"/magritte-coordinator/api/source-runtime/sources/connection-parameters/getForScopedToken/bulk",
		"/magritte-coordinator/api/source-runtime/sources/connection-parameters/getForUserSession/bulk",
	]) {
		const out = await call("PUT", path, { sources: [rid, other] });
		expect(out[rid].baseUrl).toBe("https://api.local");
		expect(out[other].baseUrl).toBe("https://two.local");
	}
	const credentials = await call("PUT", `${runtime}/resolved-credentials/bulk`, { sources: [rid] });
	expect(credentials).toEqual({ [rid]: { username: "svc", password: "p4ss" } });
	const high = await call("PUT", "/magritte-coordinator/api/source-runtime/sources/proxy-tokens/getForHighTrustEnv/bulk", { sources: [rid, other] });
	const low = await call("PUT", "/magritte-coordinator/api/source-runtime/sources/proxy-tokens/getForLowTrustEnv/bulk", { sources: [rid] });
	expect(Object.keys(high).sort()).toEqual([rid, other].sort());
	expect(Object.keys(low)).toEqual([rid]);
	expect(low[rid]).not.toBe(high[rid]);
	expect(high[rid]).not.toBe(high[other]);
	expect(getCredential<{ trust: string; sourceIds: string[] }>("source-runtime-proxy", high[rid])).toMatchObject({ trust: "high", sourceIds: [rid] });
	expect(getCredential<{ trust: string }>("source-runtime-proxy", low[rid])?.trust).toBe("low");
	await call("PUT", `${runtime}/proxy-tokens/getForLowTrustEnv/bulk`, { sources: ["ri.magritte.main.source.missing"] }, 404);
	await call("PUT", `${runtime}/resolved-credentials/bulk`, { sources: [] }, 400);
});

test("runtime lookups read changed source parameters and credentials without restarting", async () => {
	const rid = await createSource("Mutable", { type: "rest", connectionParameters: { host: "before.local" }, credentials: { username: "before" } });
	const parametersPath = "/magritte-coordinator/api/source-runtime/sources/connection-parameters/getForHighTrustEnv/bulk";
	const credentialsPath = "/magritte-coordinator/api/source-runtime/sources/resolved-credentials/bulk";
	expect(await call("PUT", parametersPath, { sources: [rid] })).toEqual({ [rid]: { host: "before.local" } });
	await call("PUT", `/magritte-coordinator/api/source-store/v2/sources/${rid}`, { patchSourceConfigRequest: { updatedSourceConfig: { type: "rest", connectionParameters: { host: "after.local" }, credentials: { username: "after" } } } });
	expect(await call("PUT", parametersPath, { sources: [rid] })).toEqual({ [rid]: { host: "after.local" } });
	expect(await call("PUT", credentialsPath, { sources: [rid] })).toEqual({ [rid]: { username: "after" } });
});

test("other users cannot read a source's runtime parameters", async () => {
	const rid = await createSource("Private", { type: "rest", baseUrl: "https://private.local" });
	await userContext.run({ ...fallbackUser, id: crypto.randomUUID(), isAdmin: false }, async () => {
		await call("PUT", `${runtime}/connection-parameters/getForHighTrustEnv/bulk`, { sources: [rid] }, 403);
		await call("PUT", `${runtime}/proxy-tokens/getForHighTrustEnv/bulk`, { sources: [rid] }, 403);
	});
});
