import { beforeAll, expect, test } from "bun:test";
import { kvGet, pg } from "../db";
import { getCredential } from "../lib/credentials";
import { currentUser } from "../lib/current-user";
import { enrollmentRid } from "../lib/workspace-settings-store";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const call = async (method: string, path: string, data?: unknown, status = 200) => {
	const url = new URL(path, "http://localhost");
	const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: data === undefined ? undefined : JSON.stringify(data) });
	const result = await dispatch(req, url, path);
	expect(result?.status).toBe(status);
	return result?.json();
};

test("container source resolution issues persisted one-time credentials", async () => {
	const sourceRid = await call("POST", "/magritte-coordinator/api/source-store/source/v2", { name: "Warehouse", source: { type: "postgres", host: "db.internal" } });
	const resolved = await call("POST", "/foundry-container-service/api/internal/sources", { sources: [sourceRid] });
	const pair = resolved.resolvedSources[0].datasetLocator.datasetProperties.credential.oneTimeAccessKeyAndSecretPair;
	expect(pair.accessKey).toBeString();
	expect(pair.secret).toBeString();
	const second = await call("POST", "/foundry-container-service/api/internal/sources", { sources: [sourceRid, sourceRid] });
	const secondPair = second.resolvedSources[0].datasetLocator.datasetProperties.credential.oneTimeAccessKeyAndSecretPair;
	expect(second.resolvedSources).toHaveLength(1);
	expect(secondPair.accessKey).not.toBe(pair.accessKey);
	expect(secondPair.secret).not.toBe(pair.secret);
	const stored = getCredential<{ sourceRid: string; secretDigest: string; expiresAt: string }>("external-system-access", pair.accessKey);
	expect(Date.parse(stored?.expiresAt ?? "")).toBeGreaterThan(Date.now());
	expect(stored?.sourceRid).toBe(sourceRid);
	expect(stored?.secretDigest).toBe(new Bun.CryptoHasher("sha256").update(pair.secret).digest("hex"));
	expect((await kvGet<{ sourceRid: string }>("external-systems", `${currentUser().id}:source:${sourceRid}`))?.sourceRid).toBe(sourceRid);
	expect(await call("POST", "/foundry-container-service/api/internal/sources", { sources: ["missing"] }, 404)).toMatchObject({ errorName: "Default:NotFound" });
	await call("DELETE", `/magritte-coordinator/api/sources/${sourceRid}`);
});

test("direct egress setup persists encrypted credentials without echoing secrets", async () => {
	const secret = `password-${crypto.randomUUID()}`;
	const response = await call("POST", "/foundry-container-service/api/internal/direct-egress-and-credentials", { credentials: { warehouse: { username: "reader", password: secret } }, networkEgressPolicyRids: [] });
	expect(response).toEqual({ networkEgressPolicyRids: [], credentialAliases: ["warehouse"] });
	expect(getCredential<Record<string, unknown>>("external-system-direct", currentUser().id)?.warehouse).toEqual({ username: "reader", password: secret });
	const [row] = await pg`select ciphertext from encrypted_credentials where scope = 'external-system-direct' and id = ${currentUser().id}`;
	expect(String(row.ciphertext)).not.toContain(secret);
	expect(await kvGet("external-systems", `${currentUser().id}:direct`)).toEqual(response);
	const updated = await call("POST", "/foundry-container-service/api/internal/direct-egress-and-credentials", { credentials: { analytics: "token" }, networkEgressPolicyRids: [] });
	expect(updated.credentialAliases).toEqual(["analytics"]);
	expect(getCredential<Record<string, unknown>>("external-system-direct", currentUser().id)).toEqual({ analytics: "token" });
	expect(await kvGet("external-systems", `${currentUser().id}:direct`)).toEqual(updated);
});

test("revoked direct egress policy cannot replace accepted configuration", async () => {
	const policies = "/resource-policy-manager/api/network-egress-policies";
	const path = "/foundry-container-service/api/internal/direct-egress-and-credentials";
	const { rid } = await call("POST", `${policies}/create`, { enrollment: enrollmentRid, address: { type: "domain", domain: "warehouse.invalid" } });
	try {
		const result = await call("POST", path, { networkEgressPolicyRids: [rid, rid], credentials: { accepted: "token" } });
		expect(result).toEqual({ networkEgressPolicyRids: [rid], credentialAliases: ["accepted"] });
		await call("POST", `${policies}/revocation`, { policyRid: rid, isRevoked: true });
		await call("POST", path, { networkEgressPolicyRids: [rid], credentials: { rejected: "other" } }, 403);
		expect(await kvGet("external-systems", `${currentUser().id}:direct`)).toEqual(result);
		expect(getCredential("external-system-direct", currentUser().id)).toEqual({ accepted: "token" });
	} finally {
		await call("DELETE", `${policies}/force-delete/${rid}`);
	}
});
