import { beforeAll, describe, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const projectA = `ri.compass.main.folder.cipher-a-${suffix}`;

const as = (u: { id: string; username: string }): CurrentUser => ({
	id: u.id,
	username: u.username,
	displayName: u.username,
	email: "",
	isAdmin: false,
});

let alice: CurrentUser;
let bob: CurrentUser;

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost/bellaso/api${path}`);
	const req = new Request(url, {
		method,
		headers: data === undefined ? {} : { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	const response = await userContext.run(user, async () => (await dispatch(req, url, url.pathname)) as Response);
	const text = await response.text();
	return { status: response.status, body: text ? JSON.parse(text) : undefined };
};

const key = {
	type: "aesGcmSivKeyV1",
	aesGcmSivKeyV1: { key: Buffer.alloc(32, 9).toString("base64"), keyRetrievalMethod: "SINGLE_GLOBAL_KEY_ENCRYPTION_TYPE" },
};

const permit = (requestType: string) => ({
	type: "rateLimitedRequestPermit",
	rateLimitedRequestPermit: { requestType, rateLimit: null, rateLimitResetPeriod: null, allowedToBypassCheckpoint: false },
});

let channelRid = "";
let licenseRid = "";
let cipherText = "";

beforeAll(async () => {
	await loadServices();
	const a = await createUser({ username: `cipher-alice-${suffix}`, isAdmin: false });
	const b = await createUser({ username: `cipher-bob-${suffix}`, isAdmin: false });
	alice = as(a);
	bob = as(b);
	setOrganizationMembers(createOrganization(`cipher-org-a-${suffix}`).rid, [a.id]);
	setOrganizationMembers(createOrganization(`cipher-org-b-${suffix}`).rid, [b.id]);
	const now = new Date().toISOString();
	resources.push({ rid: projectA, name: `cipher-a-${suffix}`, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: a.id, createdAt: now, updatedAt: now });
	const created = await call(alice, "POST", "/cipher-registry/createCipherChannelWithKeys", {
		projectRid: projectA,
		cipherChannelName: `channel-${suffix}`,
		cipherTextVersion: "V2_PREFIXED_AND_SUFFIXED_VERSION",
		cipherChannelType: "AES_GCM_SIV_V1",
		encryptionKey: key,
		decryptionKey: key,
	});
	channelRid = created.body.cipherChannel.cipherChannelRid;
	licenseRid = (
		await call(alice, "POST", "/license-registry/createCipherLicense", {
			cipherLicenseName: `license-${suffix}`,
			cipherChannelRid: channelRid,
			permits: [permit("ENCRYPT"), permit("DECRYPT")],
		})
	).body;
	const encrypted = await call(alice, "POST", "/cipher-evaluation/bulkEncryptV2", {
		cipherChannelRid: channelRid,
		stringsToEncrypt: ["alice-secret"],
	});
	cipherText = encrypted.body.bulkEncryptionResult.successfulBulkEncryption.plainTextToEncryptedString["alice-secret"];
});

describe("cipher channels across organizations", () => {
	test("the owner decrypts her own cipher text", async () => {
		const result = await call(alice, "POST", "/cipher-evaluation/bulkDecryptV2", { stringsToDecrypt: [cipherText] });
		expect(result.body.cipherTextToDecryptionResult[cipherText].successfulDecryption.decryptedString).toBe("alice-secret");
	});

	test("a user from another organization cannot see the channel", async () => {
		const result = await call(bob, "GET", `/cipher-registry/getCipherChannel?cipherChannelRid=${channelRid}`);
		expect(result.status).toBe(404);
		expect(licenseRid).toStartWith("ri.bellaso.main.cipher-license.");
	});

	test("a user from another organization cannot decrypt the channel's cipher text", async () => {
		const result = await call(bob, "POST", "/cipher-evaluation/bulkDecryptV2", { stringsToDecrypt: [cipherText] });
		const entry = result.body?.cipherTextToDecryptionResult?.[cipherText];
		expect(entry?.successfulDecryption).toBeUndefined();
		expect(JSON.stringify(result.body)).not.toContain("alice-secret");
	});
});

describe("cipher body rid padding", () => {
	test("padding the body with rids does not let another organization encrypt on the channel", async () => {
		const padding = Array.from({ length: 600 }, (_, i) => `ri.compass.main.folder.pad-${i}`);
		const result = await call(bob, "POST", "/cipher-evaluation/bulkEncryptV2", {
			padding,
			cipherChannelRid: channelRid,
			stringsToEncrypt: ["bob-plain"],
		});
		expect(JSON.stringify(result.body)).not.toContain("successfulBulkEncryption");
	});

	test("padding the body with rids does not let another organization decrypt image selections", async () => {
		const padding = Array.from({ length: 600 }, (_, i) => `ri.compass.main.folder.pad-${i}`);
		const result = await call(bob, "POST", "/cipher-evaluation/decryptSelections", {
			padding,
			image: "x",
			selections: [{ cipherChannelRid: channelRid }],
		});
		expect(JSON.stringify(result.body)).not.toContain('"type":"success"');
	});
});
