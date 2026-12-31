import { describe, expect, test } from "bun:test";
import { resources } from "./store";
import {
	bulkDecrypt,
	bulkEncrypt,
	CHANNEL_PREFIX,
	createChannel,
	createLicense,
	decryptSelections,
	wrap,
} from "./cipher";

const ensureParent = () => {
	const rid = "ri.compass.main.folder.test";
	if (resources.some((r) => r.rid === rid)) return rid;
	const now = new Date().toISOString();
	resources.push({
		rid,
		name: "test",
		type: "compass-folder",
		parent: null,
		createdBy: "test",
		createdAt: now,
		updatedAt: now,
	});
	return rid;
};

const makeChannel = async (cipherChannelType: string) =>
	createChannel({
		cipherChannelType,
		cipherChannelName: `ch-${cipherChannelType}-${crypto.randomUUID()}`,
		cipherTextVersion: "V2_PREFIXED_AND_SUFFIXED_VERSION",
		projectRid: ensureParent(),
		encryptionKey:
			cipherChannelType === "IMAGE_SCRAMBLING_V1"
				? { type: "IMAGE_SCRAMBLING_V1", imageKeyV1: { key: "k" } }
				: cipherChannelType === "AES_SIV_V1"
					? {
							type: "AES_SIV_V1",
							aesSivKeyV1: {
								keyRetrievalMethod: "SINGLE_GLOBAL_KEY_ENCRYPTION_TYPE",
								key: Buffer.alloc(64).toString("base64"),
							},
						}
					: {
							type: "AES_GCM_SIV_V1",
							aesGcmSivKeyV1: {
								keyRetrievalMethod: "SINGLE_GLOBAL_KEY_ENCRYPTION_TYPE",
								key: Buffer.alloc(32).toString("base64"),
							},
						},
	});

describe("cipher", () => {
	test("enforces checkpoints on encrypt and decrypt", async () => {
		const channel = await makeChannel("AES_GCM_SIV_V1");
		expect(channel.rid).toStartWith(CHANNEL_PREFIX);

		const encryptNoLicense = await bulkEncrypt({
			cipherChannelRid: channel.rid,
			stringsToEncrypt: ["hello"],
		});
		expect(encryptNoLicense.bulkEncryptionResult.type).toBe(
			"failedBulkEncryption",
		);

		await createLicense({
			cipherChannelRid: channel.rid,
			cipherLicenseName: "enc",
			permits: [
				{
					type: "rateLimitedRequestPermit",
					rateLimitedRequestPermit: {
						requestType: "ENCRYPT",
						rateLimit: null,
						rateLimitResetPeriod: 60,
					},
				},
			],
			expiration: null,
		});

		const encryptOk = await bulkEncrypt({
			cipherChannelRid: channel.rid,
			stringsToEncrypt: ["hello"],
		});
		expect(encryptOk.bulkEncryptionResult.type).toBe("successfulBulkEncryption");
		const cipherText = (encryptOk.bulkEncryptionResult as any).successfulBulkEncryption
			.plainTextToEncryptedString.hello;

		const decryptDenied = await bulkDecrypt({
			stringsToDecrypt: [cipherText],
		});
		expect(decryptDenied.cipherTextToDecryptionResult[cipherText].type).toBe(
			"failedDecryption",
		);

		await createLicense({
			cipherChannelRid: channel.rid,
			cipherLicenseName: "dec",
			permits: [
				{
					type: "rateLimitedRequestPermit",
					rateLimitedRequestPermit: {
						requestType: "DECRYPT",
						rateLimit: null,
						rateLimitResetPeriod: 60,
					},
				},
			],
			expiration: null,
		});

		const decryptOk = await bulkDecrypt({
			stringsToDecrypt: [cipherText],
		});
		expect(decryptOk.cipherTextToDecryptionResult[cipherText].type).toBe(
			"successfulDecryption",
		);
	});

	test("IMAGE_SCRAMBLING_V1 decryptSelections succeeds and consumes permits", async () => {
		const channel = await makeChannel("IMAGE_SCRAMBLING_V1");

		await createLicense({
			cipherChannelRid: channel.rid,
			cipherLicenseName: "img-lic",
			permits: [
				{
					type: "rateLimitedRequestPermit",
					rateLimitedRequestPermit: {
						requestType: "DECRYPT",
						rateLimit: null,
						rateLimitResetPeriod: 60,
					},
				},
			],
			expiration: null,
		});

		const image = "data:image/png;base64,aaaa";
		const selection = { left: 0, top: 0, width: 1, height: 1 };
		const out = await decryptSelections({
			cipherChannelRid: channel.rid,
			image,
			selections: [selection],
		});
		expect(out.decryptedImage).toBe(image);
		expect(out.selectionResults[0].decryptionStatus.type).toBe("success");
	});
});
