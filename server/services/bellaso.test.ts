import { describe, expect, test } from "bun:test";
import { byRid, resources } from "../lib/store";
import { bellasoService } from "./bellaso";
import compass from "./compass";
import graphqlGateway from "./graphql-gateway";

const call = async (method: string, path: string, bodyObj: unknown = {}) => {
	const url = new URL(`http://localhost/bellaso/api${path}`);
	const ctx = {
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => bodyObj,
	};
	const response = (await bellasoService.handle(ctx)) as Response;
	const text = await response.text();
	return {
		status: response.status,
		body: text ? JSON.parse(text) : undefined,
	};
};

const rid = () => crypto.randomUUID();
const globalKey = (bytes: number) =>
	Buffer.alloc(bytes, 7).toString("base64");

const createChannel = async (
	type: string,
	extra: Record<string, unknown> = {},
) => {
	const name = `channel-${rid()}`;
	const key =
		type === "AES_GCM_SIV_V1"
			? {
					type: "aesGcmSivKeyV1",
					aesGcmSivKeyV1: {
						key: globalKey(32),
						keyRetrievalMethod: "SINGLE_GLOBAL_KEY_ENCRYPTION_TYPE",
					},
				}
			: type === "AES_SIV_V1"
				? {
						type: "aesSivKeyV1",
						aesSivKeyV1: {
							key: globalKey(64),
							keyRetrievalMethod: "SINGLE_GLOBAL_KEY_ENCRYPTION_TYPE",
						},
					}
				: {
						type: "sha256KeyV1",
						sha256KeyV1: { pepperSecret: "a-long-enough-pepper" },
					};
	const response = await call("POST", "/cipher-registry/createCipherChannelWithKeys", {
		projectRid: "ri.compass.main.folder.datasets",
		cipherChannelName: name,
		cipherTextVersion: "V2_PREFIXED_AND_SUFFIXED_VERSION",
		cipherChannelType: type,
		encryptionKey: key,
		decryptionKey: type === "SHA_256_V1" ? undefined : key,
		...extra,
	});
	return { name, response };
};

const permit = (requestType: string, rateLimit: number | null = null) => ({
	type: "rateLimitedRequestPermit",
	rateLimitedRequestPermit: {
		requestType,
		rateLimit,
		rateLimitResetPeriod: null,
		allowedToBypassCheckpoint: false,
	},
});

const license = async (channelRid: string, permits: unknown[], extra = {}) => {
	const response = await call("POST", "/license-registry/createCipherLicense", {
		cipherLicenseName: `license-${rid()}`,
		cipherChannelRid: channelRid,
		permits,
		licenseEditorsCanMoveBtwnProjects: false,
		...extra,
	});
	return response.body as string;
};

const encrypt = async (channelRid: string, strings: string[]) =>
	(
		await call("POST", "/cipher-evaluation/bulkEncryptV2", {
			cipherChannelRid: channelRid,
			stringsToEncrypt: strings,
		})
	).body.bulkEncryptionResult;

describe("cipher registry", () => {
	test("creating a channel registers a compass resource and returns the channel", async () => {
		const { name, response } = await createChannel("AES_GCM_SIV_V1");
		expect(response.status).toBe(200);
		const channel = response.body.cipherChannel;
		expect(channel.cipherChannelRid).toStartWith("ri.bellaso.main.cipher-channel.");
		expect(channel.cipherChannelName).toBe(name);
		expect(channel.cipherType).toBe("AES_GCM_SIV_V1");
		const resource = byRid(channel.cipherChannelRid);
		expect(resource?.type).toBe("cipher-channel");
		expect(resource?.parent).toBe("ri.compass.main.folder.datasets");
		const fetched = await call(
			"GET",
			`/cipher-registry/getCipherChannel?cipherChannelRid=${channel.cipherChannelRid}`,
		);
		expect(fetched.body.cipherChannelName).toBe(name);
		const url = new URL(
			`http://localhost/compass/api/resources/${channel.cipherChannelRid}`,
		);
		const decorated = await (
			await compass.handle({
				url,
				path: url.pathname,
				method: "GET",
				req: new Request(url),
				body: async () => ({}),
			})
		)?.json();
		expect(decorated.type).toBe("cipher-channel");
	});

	test("new channels and licenses show in the cipher splash recents", async () => {
		const { name, response } = await createChannel("AES_SIV_V1");
		const channelRid = response.body.cipherChannel.cipherChannelRid;
		const licenseName = `license-${rid()}`;
		const licenseRid = await license(channelRid, [permit("ENCRYPT")], {
			cipherLicenseName: licenseName,
		});
		const url = new URL("http://localhost/graphql-gateway/api/bulk");
		const payload = {
			operations: {},
			requests: [
				{
					hash: "f21b31258a547176d4f05976ef1dddc3642dc7f45627dfcb9617529a520da7a2",
					name: "SplashTableQuery",
					variables: { resourceTypes: ["CIPHER_CHANNEL", "CIPHER_LICENSE"] },
				},
			],
		};
		const gql = await graphqlGateway.handle({
			path: url.pathname,
			url,
			method: "POST",
			req: new Request(url, { method: "POST", body: JSON.stringify(payload) }),
			body: async () => payload,
		});
		expect(gql?.status).toBe(200);
		const line = (await gql?.text())?.split("\n")[0] ?? "";
		expect(line).toStartWith("data:");
		const result = JSON.parse(line.slice(5));
		expect(result.errors).toBeUndefined();
		expect(result.data.recents).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					recent: expect.objectContaining({
						rid: channelRid,
						name,
						openUrl: `/workspace/cipher-app/cipher-channel/${channelRid}`,
					}),
				}),
				expect.objectContaining({
					recent: expect.objectContaining({
						rid: licenseRid,
						name: licenseName,
						openUrl: `/workspace/cipher-app/cipher-license/${licenseRid}`,
					}),
				}),
			]),
		);
	});

	test("rejects duplicate names, bad keys and unknown folders", async () => {
		const { name } = await createChannel("SHA_256_V1");
		const duplicate = await call("POST", "/cipher-registry/createCipherChannelWithKeys", {
			projectRid: "ri.compass.main.folder.datasets",
			cipherChannelName: name,
			cipherChannelType: "SHA_256_V1",
			encryptionKey: {
				type: "sha256KeyV1",
				sha256KeyV1: { pepperSecret: "a-long-enough-pepper" },
			},
		});
		expect(duplicate.status).toBe(409);
		expect(duplicate.body.errorName).toBe("Bellaso:DuplicateName");
		const shortPepper = await call("POST", "/cipher-registry/createCipherChannelWithKeys", {
			projectRid: "ri.compass.main.folder.datasets",
			cipherChannelName: `x-${rid()}`,
			cipherChannelType: "SHA_256_V1",
			encryptionKey: { type: "sha256KeyV1", sha256KeyV1: { pepperSecret: "short" } },
		});
		expect(shortPepper.status).toBe(400);
		const missing = await createChannel("AES_GCM_SIV_V1", {
			projectRid: "ri.compass.main.folder.nope",
		});
		expect(missing.response.status).toBe(404);
		const missingChannel = await call(
			"GET",
			"/cipher-registry/getCipherChannel?cipherChannelRid=ri.bellaso.main.cipher-channel.nope",
		);
		expect(missingChannel.status).toBe(404);
	});

	test("isChannelProbabilistic follows the cipher type", async () => {
		const gcm = (await createChannel("AES_GCM_SIV_V1")).response.body.cipherChannel;
		const siv = (await createChannel("AES_SIV_V1")).response.body.cipherChannel;
		const probe = async (channelRid: string) =>
			(
				await call(
					"GET",
					`/cipher-registry/isChannelProbabilistic?cipherChannelRid=${channelRid}`,
				)
			).body;
		expect(await probe(gcm.cipherChannelRid)).toBe(true);
		expect(await probe(siv.cipherChannelRid)).toBe(false);
	});

	test("deleting a channel removes its licenses and resources", async () => {
		const channel = (await createChannel("AES_SIV_V1")).response.body.cipherChannel;
		const licenseRid = await license(channel.cipherChannelRid, [permit("ENCRYPT")]);
		expect(byRid(licenseRid)).toBeDefined();
		const deleted = await call(
			"DELETE",
			`/cipher-registry/deleteCipherChannel?cipherChannelRid=${channel.cipherChannelRid}`,
		);
		expect(deleted.status).toBe(204);
		expect(byRid(channel.cipherChannelRid)).toBeUndefined();
		expect(byRid(licenseRid)).toBeUndefined();
		expect(
			resources.some((item) => item.rid === licenseRid),
		).toBe(false);
	});
});

describe("license registry", () => {
	test("create, list, edit and revoke", async () => {
		const channel = (await createChannel("AES_GCM_SIV_V1")).response.body.cipherChannel;
		const channelRid = channel.cipherChannelRid;
		const licenseRid = await license(channelRid, [
			permit("ENCRYPT", 5),
			permit("DECRYPT"),
		]);
		expect(licenseRid).toStartWith("ri.bellaso.main.cipher-license.");
		const list = await call(
			"GET",
			`/cipher-registry/getAllCipherLicensesForChannel?cipherChannelRid=${channelRid}`,
		);
		expect(list.body).toHaveLength(1);
		expect(list.body[0].cipherLicense.cipherLicenseRid).toBe(licenseRid);
		expect(list.body[0].cipherLicense.cipherChannelRid).toBe(channelRid);
		expect(list.body[0].cipherLicense.permits).toHaveLength(2);
		const expiration = new Date(Date.now() + 86400000).toISOString();
		const edited = await call("POST", "/license-registry/editCipherLicense", {
			cipherLicenseRid: licenseRid,
			permits: [permit("ENCRYPT", 9)],
			expiration,
		});
		expect(edited.status).toBe(204);
		const named = await call(
			"GET",
			`/license-registry/getNamedCipherLicense?cipherLicenseRid=${licenseRid}`,
		);
		expect(named.body.cipherLicense.permits).toHaveLength(1);
		expect(named.body.cipherLicense.expiration).toBe(expiration);
		expect(named.body.cipherType).toBe("AES_GCM_SIV_V1");
		const valid = await call(
			"GET",
			`/license-registry/isValidCipherChannel?cipherLicenseRid=${licenseRid}`,
		);
		expect(valid.body).toBe(true);
		const revoked = await call("POST", "/license-registry/revokeCipherLicense", {
			cipherLicenseRid: licenseRid,
		});
		expect(revoked.status).toBe(204);
		const after = await call(
			"GET",
			`/license-registry/getNamedCipherLicense?cipherLicenseRid=${licenseRid}`,
		);
		expect(after.status).toBe(404);
		expect(byRid(licenseRid)).toBeUndefined();
	});

	test("rejects duplicate license names and malformed permits", async () => {
		const channel = (await createChannel("AES_SIV_V1")).response.body.cipherChannel;
		const name = `dup-${rid()}`;
		const body = {
			cipherLicenseName: name,
			cipherChannelRid: channel.cipherChannelRid,
			permits: [permit("ENCRYPT")],
		};
		expect((await call("POST", "/license-registry/createCipherLicense", body)).status).toBe(200);
		const duplicate = await call("POST", "/license-registry/createCipherLicense", body);
		expect(duplicate.status).toBe(409);
		expect(duplicate.body.parameters.name).toBe(name);
		const bad = await call("POST", "/license-registry/createCipherLicense", {
			...body,
			cipherLicenseName: `bad-${rid()}`,
			permits: [{ type: "mystery" }],
		});
		expect(bad.status).toBe(400);
	});
});

describe("cipher evaluation", () => {
	test("encrypts and decrypts round trip with a license", async () => {
		const channel = (await createChannel("AES_SIV_V1")).response.body.cipherChannel;
		const channelRid = channel.cipherChannelRid;
		await license(channelRid, [permit("ENCRYPT"), permit("DECRYPT")]);
		const result = await encrypt(channelRid, ["alice", "bob"]);
		expect(result.type).toBe("successfulBulkEncryption");
		const map = result.successfulBulkEncryption.plainTextToEncryptedString;
		expect(map.alice).toMatch(
			/^CIPHER::ri\.bellaso\.main\.cipher-channel\.[^:]+::[^:]+::CIPHER$/,
		);
		expect(map.alice).not.toContain("alice");
		const again = await encrypt(channelRid, ["alice"]);
		expect(
			again.successfulBulkEncryption.plainTextToEncryptedString.alice,
		).toBe(map.alice);
		const decrypted = await call("POST", "/cipher-evaluation/bulkDecryptV2", {
			stringsToDecrypt: [map.alice, map.bob, "plain text"],
		});
		const results = decrypted.body.cipherTextToDecryptionResult;
		expect(results[map.alice].successfulDecryption.decryptedString).toBe("alice");
		expect(results[map.bob].successfulDecryption.decryptedString).toBe("bob");
		expect(results["plain text"].type).toBe("failedDecryption");
		const tampered = map.alice.replace(/::([^:]+)::CIPHER$/, (_, token) => `::${token.slice(0, -2)}AA::CIPHER`);
		const bad = await call("POST", "/cipher-evaluation/bulkDecryptV2", {
			stringsToDecrypt: [tampered],
		});
		expect(bad.body.cipherTextToDecryptionResult[tampered].type).toBe("failedDecryption");
	});

	test("probabilistic channels produce distinct cipher texts that still decrypt", async () => {
		const channel = (await createChannel("AES_GCM_SIV_V1")).response.body.cipherChannel;
		await license(channel.cipherChannelRid, [permit("ENCRYPT"), permit("DECRYPT")]);
		const first = (await encrypt(channel.cipherChannelRid, ["x"])).successfulBulkEncryption.plainTextToEncryptedString.x;
		const second = (await encrypt(channel.cipherChannelRid, ["x"])).successfulBulkEncryption.plainTextToEncryptedString.x;
		expect(first).not.toBe(second);
		const decrypted = await call("POST", "/cipher-evaluation/bulkDecryptV2", {
			stringsToDecrypt: [first, second],
		});
		for (const text of [first, second])
			expect(
				decrypted.body.cipherTextToDecryptionResult[text].successfulDecryption.decryptedString,
			).toBe("x");
	});

	test("hash channels are deterministic and cannot be decrypted", async () => {
		const channel = (await createChannel("SHA_256_V1")).response.body.cipherChannel;
		await license(channel.cipherChannelRid, [permit("ENCRYPT")]);
		const hashed = (await encrypt(channel.cipherChannelRid, ["x"])).successfulBulkEncryption.plainTextToEncryptedString.x;
		const again = (await encrypt(channel.cipherChannelRid, ["x"])).successfulBulkEncryption.plainTextToEncryptedString.x;
		expect(hashed).toBe(again);
		const decrypted = await call("POST", "/cipher-evaluation/bulkDecryptV2", {
			stringsToDecrypt: [hashed],
		});
		expect(decrypted.body.cipherTextToDecryptionResult[hashed].type).toBe("failedDecryption");
	});

	test("requests without a license, with an expired license or past the limit fail", async () => {
		const channel = (await createChannel("AES_SIV_V1")).response.body.cipherChannel;
		const channelRid = channel.cipherChannelRid;
		expect((await encrypt(channelRid, ["a"])).type).toBe("failedBulkEncryption");
		const expired = await license(channelRid, [permit("ENCRYPT")], {
			expiration: new Date(Date.now() - 1000).toISOString(),
		});
		expect((await encrypt(channelRid, ["a"])).type).toBe("failedBulkEncryption");
		await call("POST", "/license-registry/revokeCipherLicense", { cipherLicenseRid: expired });
		const limited = await license(channelRid, [permit("ENCRYPT", 2)]);
		expect((await encrypt(channelRid, ["a", "b"])).type).toBe("successfulBulkEncryption");
		const over = await encrypt(channelRid, ["c"]);
		expect(over.type).toBe("failedBulkEncryption");
		expect(over.failedBulkEncryption.reasonForFailure).toContain("rate limit");
		const limits = await call(
			"GET",
			`/cipher-evaluation/getRateLimitsForChannel?cipherChannelRid=${channelRid}&requestType=ENCRYPT`,
		);
		expect(limits.body[limited]).toEqual({
			type: "rateLimitCount",
			rateLimitCount: { remaining: 0 },
		});
		const count = await call(
			"GET",
			`/cipher-evaluation/getMyRequestCount?cipherLicenseRid=${limited}&requestType=ENCRYPT`,
		);
		expect(count.body.count).toBe(2);
		expect(typeof count.body.lastResetTime).toBe("string");
	});

	test("unlimited licenses report unlimited and compromised channels refuse", async () => {
		const channel = (await createChannel("AES_SIV_V1")).response.body.cipherChannel;
		const channelRid = channel.cipherChannelRid;
		const licenseRid = await license(channelRid, [permit("ENCRYPT")]);
		const limits = await call(
			"GET",
			`/cipher-evaluation/getRateLimitsForChannel?cipherChannelRid=${channelRid}&requestType=ENCRYPT`,
		);
		expect(limits.body[licenseRid].type).toBe("rateLimitUnlimited");
		const none = await call(
			"GET",
			`/cipher-evaluation/getRateLimitsForChannel?cipherChannelRid=${channelRid}&requestType=DECRYPT`,
		);
		expect(none.body).toEqual({});
		await call("POST", "/cipher-registry/markCipherChannelAsCompromised", {
			cipherChannelRid: channelRid,
		});
		const refused = await encrypt(channelRid, ["a"]);
		expect(refused.type).toBe("failedBulkEncryption");
		const fetched = await call(
			"GET",
			`/cipher-registry/getCipherChannel?cipherChannelRid=${channelRid}`,
		);
		expect(fetched.body.isCompromised).toBe(true);
	});
});
