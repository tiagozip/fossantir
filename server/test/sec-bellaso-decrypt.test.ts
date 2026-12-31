import { beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const projectA = `ri.compass.main.folder.sbd-a-${suffix}`;
let alice: CurrentUser;
let bob: CurrentUser;

const as = (u: { id: string; username: string }): CurrentUser => ({ id: u.id, username: u.username, displayName: u.username, email: "", isAdmin: false });

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost/bellaso/api${path}`);
	const req = new Request(url, {
		method,
		headers: data === undefined ? {} : { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	const response = await userContext.run(user, () => dispatch(req, url, url.pathname));
	if (!response) throw new Error(`unhandled ${path}`);
	return response;
};

beforeAll(async () => {
	await loadServices();
	alice = as(await createUser({ username: `sbd-alice-${suffix}`, isAdmin: false }));
	bob = as(await createUser({ username: `sbd-bob-${suffix}`, isAdmin: false }));
	setOrganizationMembers(createOrganization(`sbd-a-${suffix}`).rid, [alice.id]);
	setOrganizationMembers(createOrganization(`sbd-b-${suffix}`).rid, [bob.id]);
	const now = new Date().toISOString();
	resources.push({ rid: projectA, name: `sbd-a-${suffix}`, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: alice.id, createdAt: now, updatedAt: now });
});

test("a user from another organization cannot decrypt cipher text of a channel they cannot see", async () => {
	const key = { type: "aesGcmSivKeyV1", aesGcmSivKeyV1: { key: Buffer.alloc(32, 3).toString("base64"), keyRetrievalMethod: "SINGLE_GLOBAL_KEY_ENCRYPTION_TYPE" } };
	const created = await call(alice, "POST", "/cipher-registry/createCipherChannelWithKeys", {
		projectRid: projectA,
		cipherChannelName: `sbd-${suffix}`,
		cipherChannelType: "AES_GCM_SIV_V1",
		encryptionKey: key,
		decryptionKey: key,
	});
	expect(created.status).toBe(200);
	const channelRid = (await created.json()).cipherChannel.cipherChannelRid;
	const permits = ["ENCRYPT", "DECRYPT"].map((requestType) => ({ type: "rateLimitedRequestPermit", rateLimitedRequestPermit: { requestType, rateLimit: null, rateLimitResetPeriod: null } }));
	expect((await call(alice, "POST", "/license-registry/createCipherLicense", { cipherChannelRid: channelRid, cipherLicenseName: `sbd-l-${suffix}`, permits })).status).toBe(200);
	const encrypted = await (await call(alice, "POST", "/cipher-evaluation/bulkEncryptV2", { cipherChannelRid: channelRid, stringsToEncrypt: ["top secret"] })).json();
	const cipherText = encrypted.bulkEncryptionResult.successfulBulkEncryption.plainTextToEncryptedString["top secret"];
	expect(cipherText).toStartWith("CIPHER::");

	const own = await (await call(alice, "POST", "/cipher-evaluation/bulkDecryptV2", { stringsToDecrypt: [cipherText] })).json();
	expect(own.cipherTextToDecryptionResult[cipherText].successfulDecryption.decryptedString).toBe("top secret");

	expect((await call(bob, "POST", "/cipher-evaluation/bulkEncryptV2", { cipherChannelRid: channelRid, stringsToEncrypt: ["x"] })).status).toBe(404);
	const foreign = await call(bob, "POST", "/cipher-evaluation/bulkDecryptV2", { stringsToDecrypt: [cipherText] });
	const text = await foreign.text();
	expect(text).not.toContain("top secret");
	expect(JSON.parse(text).cipherTextToDecryptionResult[cipherText].type).toBe("failedDecryption");
});
