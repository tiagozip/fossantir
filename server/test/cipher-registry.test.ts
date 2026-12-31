import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const call = async (method: string, path: string, input: unknown = {}) => {
	const url = new URL(`http://localhost/bellaso/api${path}`);
	const response = await dispatch(new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: method === "GET" || method === "DELETE" ? undefined : JSON.stringify(input),
	}), url, url.pathname);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	const text = await response.text();
	return { status: response.status, body: text ? JSON.parse(text) : undefined };
};

const channel = async (type: string) => {
	const key = type === "AES_SIV_V1"
		? { type: "aesSivKeyV1", aesSivKeyV1: { key: Buffer.alloc(64, 7).toString("base64"), keyRetrievalMethod: "SINGLE_GLOBAL_KEY_ENCRYPTION_TYPE" } }
		: { type: "aesGcmSivKeyV1", aesGcmSivKeyV1: { key: Buffer.alloc(32, 7).toString("base64"), keyRetrievalMethod: "SINGLE_GLOBAL_KEY_ENCRYPTION_TYPE" } };
	return (await call("POST", "/cipher-registry/createCipherChannelWithKeys", {
		projectRid: "ri.compass.main.folder.datasets", cipherChannelName: `registry-${crypto.randomUUID()}`,
		cipherChannelType: type, cipherTextVersion: "V2_PREFIXED_AND_SUFFIXED_VERSION", encryptionKey: key, decryptionKey: key,
	})).body.cipherChannel;
};
const license = async (rid: string) => (await call("POST", "/license-registry/createCipherLicense", {
	cipherLicenseName: `license-${crypto.randomUUID()}`, cipherChannelRid: rid,
	permits: ["ENCRYPT", "DECRYPT"].map((requestType) => ({ type: "rateLimitedRequestPermit", rateLimitedRequestPermit: { requestType, rateLimit: null, rateLimitResetPeriod: null, allowedToBypassCheckpoint: false } })),
})).body;

test("cipher registry components and lists resolve persisted channels and licenses", async () => {
	const first = await channel("AES_SIV_V1");
	const second = await channel("AES_GCM_SIV_V1");
	const firstLicense = await license(first.cipherChannelRid);
	const secondLicense = await license(second.cipherChannelRid);
	for (const path of ["/cipher-registry/getCipherLicensesForChannel", "/cipher-registry/getAccessibleCipherLicensesForChannel"]) {
		const result = await call("GET", `${path}?cipherChannelRid=${first.cipherChannelRid}`);
		expect(result.status).toBe(200);
		expect(result.body).toHaveLength(1);
		expect(result.body[0].cipherLicense.cipherLicenseRid).toBe(firstLicense);
		expect(result.body[0].cipherLicense.permits).toHaveLength(2);
	}
	for (const [path, param, id, expected] of [
		["/cipher-registry/getEncrypter", "encrypterRid", first.cipherChannelRid, first],
		["/cipher-registry/getEncrypterByRid", "encrypterRid", second.cipherChannelRid, second],
		["/cipher-registry/getDecrypter", "decrypterRid", first.cipherChannelRid, first],
		["/cipher-registry/getDecrypterByRid", "decrypterRid", second.cipherChannelRid, second],
		["/cipher-registry/getEncrypterForCipherLicense", "cipherLicenseRid", firstLicense, first],
		["/cipher-registry/getDecrypterForCipherLicense", "cipherLicenseRid", secondLicense, second],
	] as const) {
		const result = await call("GET", `${path}?${param}=${id}`);
		expect(result.status).toBe(200);
		expect(result.body.cipherChannelRid).toBe(expected.cipherChannelRid);
		expect(result.body.cipherType).toBe(expected.cipherType);
		expect(result.body.encryptionKey).toBeUndefined();
		expect(result.body.decryptionKey).toBeUndefined();
	}
	await call("POST", "/license-registry/revokeCipherLicense", { cipherLicenseRid: firstLicense });
	expect((await call("GET", `/cipher-registry/getEncrypterForCipherLicense?cipherLicenseRid=${firstLicense}`)).status).toBe(404);
	expect((await call("GET", `/cipher-registry/getAccessibleCipherLicensesForChannel?cipherChannelRid=${first.cipherChannelRid}`)).body).toEqual([]);
	await call("DELETE", `/cipher-registry/deleteCipherChannel?cipherChannelRid=${second.cipherChannelRid}`);
	expect((await call("GET", `/cipher-registry/getDecrypterByRid?decrypterRid=${second.cipherChannelRid}`)).status).toBe(404);
});
