import { expect, test } from "bun:test";
import { pg } from "../db";
import { bellasoService } from "../services/bellaso";

const call = async (path: string, input?: unknown, method = "POST") => {
	const url = new URL(`http://localhost/bellaso/api${path}`);
	const response = await bellasoService.handle({ req: new Request(url, {method}), url, path: url.pathname, method, body: async () => input });
	if (!response) throw new Error(`unhandled ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};

test("image selections use their own channels and consume durable license permits", async () => {
	const created = await call("/cipher-registry/createCipherChannelWithKeys", {
		projectRid: "ri.compass.main.folder.datasets",
		cipherChannelName: `image-${crypto.randomUUID()}`,
		cipherChannelType: "IMAGE_SCRAMBLING_V1",
		cipherTextVersion: "V2_PREFIXED_AND_SUFFIXED_VERSION",
		encryptionKey: { type: "imageKeyV1", imageKeyV1: { key: "local-image-key" } },
		decryptionKey: { type: "imageKeyV1", imageKeyV1: { key: "local-image-key" } },
	});
	const cipherChannelRid = created.cipherChannel.cipherChannelRid;
	try {
		const licenseRid = await call("/license-registry/createCipherLicense", {
			cipherChannelRid, cipherLicenseName: `image-license-${crypto.randomUUID()}`,
			permits: [{ type: "rateLimitedRequestPermit", rateLimitedRequestPermit: {requestType: "DECRYPT", rateLimit: 1, rateLimitResetPeriod: 3600} }],
		});
		const polygon = [{x: 0, y: 0}, {x: 1, y: 0}, {x: 1, y: 1}];
		const result = await call("/cipher-evaluation/decryptSelections", { image: "tiny-local-image", selections: [{cipherChannelRid, polygon}, {cipherChannelRid: "missing", polygon}] });
		expect(result.selectionResults[0].decryptionStatus.type).toBe("success");
		expect(result.selectionResults[1].decryptionStatus).toEqual({type: "failure", failure: {reason: "CIPHER_CHANNEL_DOES_NOT_SUPPORT_IMAGERY"}});
		const exhausted = await call("/cipher-evaluation/decryptSelections", { image: "tiny-local-image", selections: [{cipherChannelRid, polygon}] });
		expect(exhausted.selectionResults[0].decryptionStatus).toEqual({type: "failure", failure: {reason: "RATE_LIMIT_REACHED"}});
		const usage = await pg`select count from cipher_usage where license_rid = ${licenseRid} and request_type = 'DECRYPT'`;
		expect(usage[0].count).toBe(1);
	} finally {
		const url = new URL(`http://localhost/bellaso/api/cipher-registry/deleteCipherChannel?cipherChannelRid=${cipherChannelRid}`);
		const response = await bellasoService.handle({ req: new Request(url, {method: "DELETE"}), url, path: url.pathname, method: "DELETE", body: async () => undefined });
		expect(response?.status).toBe(204);
	}
});
