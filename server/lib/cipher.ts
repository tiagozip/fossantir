import {
	createCipheriv,
	createDecipheriv,
	createHmac,
	randomBytes,
	scryptSync,
	timingSafeEqual,
} from "crypto";
import { pg } from "../db";
import { authorize, READ, requireWrite } from "./access";
import { byRid, me, resources, scheduleFlush } from "./store";

export type CipherType =
	| "AES_SIV_V1"
	| "AES_GCM_SIV_V1"
	| "SHA_256_V1"
	| "SHA_512_V1"
	| "IMAGE_SCRAMBLING_V1";

export type RequestType = "ENCRYPT" | "DECRYPT";

type Permit = {
	type: string;
	[key: string]: any;
};

type StoredKey = {
	type: string;
	key?: string;
	pepperSecret?: string;
	keyRetrievalMethod?: string;
};

export type Channel = {
	rid: string;
	name: string;
	cipherType: CipherType;
	cipherTextVersion: string;
	parentRid: string;
	encryptionKey: StoredKey;
	decryptionKey: StoredKey | null;
	compromised: boolean;
	createdBy: string;
	createdAt: string;
};

export type License = {
	rid: string;
	channelRid: string;
	name: string;
	permits: Permit[];
	expiration: string | null;
	editorsCanMove: boolean;
	createdBy: string;
	createdAt: string;
};

export class CipherError extends Error {
	constructor(
		readonly status: number,
		readonly errorCode: string,
		readonly errorName: string,
		readonly parameters: Record<string, unknown> = {},
	) {
		super(errorName);
	}
}

export const CHANNEL_PREFIX = "ri.bellaso.main.cipher-channel.";
export const LICENSE_PREFIX = "ri.bellaso.main.cipher-license.";
const DEFAULT_RESET_SECONDS = 86400;
const KEY_BYTES: Partial<Record<CipherType, number>> = {
	AES_GCM_SIV_V1: 32,
	AES_SIV_V1: 64,
};
const CIPHER_TYPES = new Set<string>([
	"AES_SIV_V1",
	"AES_GCM_SIV_V1",
	"SHA_256_V1",
	"SHA_512_V1",
	"IMAGE_SCRAMBLING_V1",
]);

const iso = (value: unknown) =>
	value instanceof Date ? value.toISOString() : (value as string);

const channelOf = (row: Record<string, any>): Channel => ({
	rid: row.rid,
	name: row.name,
	cipherType: row.cipher_type,
	cipherTextVersion: row.cipher_text_version,
	parentRid: row.parent_rid,
	encryptionKey: row.encryption_key,
	decryptionKey: row.decryption_key,
	compromised: row.compromised,
	createdBy: row.created_by,
	createdAt: iso(row.created_at),
});

const licenseOf = (row: Record<string, any>): License => ({
	rid: row.rid,
	channelRid: row.channel_rid,
	name: row.name,
	permits: row.permits,
	expiration: row.expiration ? iso(row.expiration) : null,
	editorsCanMove: row.editors_can_move,
	createdBy: row.created_by,
	createdAt: iso(row.created_at),
});

const notFound = (name: string) => new CipherError(404, "NOT_FOUND", name);

export const getChannel = async (rid: string) => {
	if (!byRid(rid)) return undefined;
	if (!(await authorize(rid, READ)).allowed) return undefined;
	const rows = await pg`select * from cipher_channels where rid = ${rid}`;
	return rows[0] ? channelOf(rows[0]) : undefined;
};

export const getLicense = async (rid: string) => {
	if (!byRid(rid)) return undefined;
	if (!(await authorize(rid, READ)).allowed) return undefined;
	const rows = await pg`select * from cipher_licenses where rid = ${rid}`;
	return rows[0] ? licenseOf(rows[0]) : undefined;
};

export const licensesOf = async (channelRid: string) =>
	(
		await pg`select * from cipher_licenses where channel_rid = ${channelRid} order by created_at, rid`
	)
		.map(licenseOf)
		.filter((license) => byRid(license.rid));

export const isExpired = (license: License) =>
	license.expiration !== null && Date.parse(license.expiration) <= Date.now();

export const channelView = (channel: Channel) => ({
	cipherChannelRid: channel.rid,
	cipherChannelName: channel.name,
	cipherType: channel.cipherType,
	cipherTextVersion: channel.cipherTextVersion,
	isCompromised: channel.compromised,
});

export const licenseView = (license: License) => ({
	cipherLicenseRid: license.rid,
	cipherChannelRid: license.channelRid,
	permits: license.permits,
	expiration: license.expiration,
});

export const isProbabilistic = (channel: Channel) =>
	channel.cipherType === "AES_GCM_SIV_V1";

const illegalName = (name: string) =>
	name === "." || name === ".." || name.includes("/");

const normalizeKey = (
	cipherType: CipherType,
	channelRid: string,
	key: any,
): StoredKey => {
	if (!key || typeof key !== "object")
		throw new CipherError(400, "INVALID_ARGUMENT", "Default:InvalidArgument");
	const invalid = (reason: string) =>
		new CipherError(400, "INVALID_ARGUMENT", "Default:InvalidArgument", { reason });
	if (cipherType === "SHA_256_V1" || cipherType === "SHA_512_V1") {
		const variant =
			cipherType === "SHA_256_V1" ? key.sha256KeyV1 : key.sha512KeyV1;
		const pepper = variant?.pepperSecret;
		if (typeof pepper !== "string" || pepper.length < 14)
			throw invalid("pepper secret must be at least 14 characters");
		return { type: cipherType, pepperSecret: pepper };
	}
	if (cipherType === "IMAGE_SCRAMBLING_V1") {
		if (key.imageKeyV1?.key === undefined)
			throw invalid("missing image key");
		return { type: cipherType, key: String(key.imageKeyV1.key) };
	}
	const variant =
		cipherType === "AES_SIV_V1" ? key.aesSivKeyV1 : key.aesGcmSivKeyV1;
	const method = variant?.keyRetrievalMethod;
	const material = variant?.key;
	const length = KEY_BYTES[cipherType] as number;
	if (typeof material !== "string" || material.trim().length === 0)
		throw invalid("missing key");
	if (method === "SINGLE_GLOBAL_KEY_ENCRYPTION_TYPE") {
		const raw = Buffer.from(material, "base64");
		if (raw.length !== length)
			throw invalid(`key must decode to ${length} bytes`);
		return { type: cipherType, keyRetrievalMethod: method, key: material };
	}
	if (
		method !== "STRETCHING_STATIC_KEY_ENCRYPTION_TYPE" &&
		method !== "STRENGTHENED_STRETCHING_STATIC_KEY_ENCRYPTION_TYPE"
	)
		throw invalid("unknown key retrieval method");
	const cost =
		method === "STRENGTHENED_STRETCHING_STATIC_KEY_ENCRYPTION_TYPE"
			? 65536
			: 16384;
	const derived = scryptSync(material, channelRid, length, {
		N: cost,
		r: 8,
		p: 1,
		maxmem: 256 * 1024 * 1024,
	});
	return {
		type: cipherType,
		keyRetrievalMethod: method,
		key: derived.toString("base64"),
	};
};

export const createChannel = async (body: any) => {
	const cipherType = body?.cipherChannelType;
	const name = typeof body?.cipherChannelName === "string" ? body.cipherChannelName.trim() : "";
	if (!CIPHER_TYPES.has(cipherType) || !name)
		throw new CipherError(400, "INVALID_ARGUMENT", "Default:InvalidArgument");
	if (illegalName(name))
		throw new CipherError(400, "INVALID_ARGUMENT", "Bellaso:IllegalName", {
			name,
		});
	const parent = byRid(body?.projectRid ?? "");
	if (!parent || !["compass-project", "compass-folder"].includes(parent.type))
		throw notFound("Default:NotFound");
	if (
		resources.some(
			(item) =>
				item.parent === parent.rid &&
				item.name.toLowerCase() === name.toLowerCase(),
		)
	)
		throw new CipherError(409, "CONFLICT", "Bellaso:DuplicateName", { name });
	const rid = `${CHANNEL_PREFIX}${crypto.randomUUID()}`;
	const encryptionKey = normalizeKey(cipherType, rid, body.encryptionKey);
	const decryptionKey = body.decryptionKey
		? normalizeKey(cipherType, rid, body.decryptionKey)
		: null;
	const version = body.cipherTextVersion ?? "V2_PREFIXED_AND_SUFFIXED_VERSION";
	await pg`insert into cipher_channels (rid, name, cipher_type, cipher_text_version, parent_rid, encryption_key, decryption_key, created_by)
		values (${rid}, ${name}, ${cipherType}, ${version}, ${parent.rid}, ${encryptionKey}, ${decryptionKey}, ${me.id})`;
	const stamp = new Date().toISOString();
	resources.push({
		rid,
		name,
		type: "cipher-channel",
		parent: parent.rid,
		createdBy: me.id,
		createdAt: stamp,
		updatedAt: stamp,
	});
	scheduleFlush();
	return (await getChannel(rid)) as Channel;
};

const removeResource = (rid: string) => {
	const index = resources.findIndex((item) => item.rid === rid);
	if (index >= 0) resources.splice(index, 1);
	scheduleFlush();
};

export const deleteChannel = async (rid: string) => {
	const channel = await getChannel(rid);
	if (!channel) throw notFound("Default:NotFound");
	await requireWrite(rid);
	for (const license of await licensesOf(rid)) removeResource(license.rid);
	await pg`delete from cipher_channels where rid = ${rid}`;
	removeResource(rid);
};

export const markCompromised = async (rid: string) => {
	const channel = await getChannel(rid);
	if (!channel) throw notFound("Default:NotFound");
	await requireWrite(rid);
	await pg`update cipher_channels set compromised = true where rid = ${rid}`;
};

const checkPermits = (permits: unknown) => {
	if (!Array.isArray(permits))
		throw new CipherError(400, "INVALID_ARGUMENT", "Default:InvalidArgument");
	for (const permit of permits) {
		const variant = permit?.[permit?.type];
		if (
			!variant ||
			!["ENCRYPT", "DECRYPT"].includes(variant.requestType) ||
			![
				"rateLimitedRequestPermit",
				"transformsRequestPermit",
				"highTrustRequestPermit",
			].includes(permit.type)
		)
			throw new CipherError(400, "INVALID_ARGUMENT", "Default:InvalidArgument");
	}
	return permits as Permit[];
};

const checkExpiration = (expiration: unknown) => {
	if (expiration === undefined || expiration === null) return null;
	const time = Date.parse(String(expiration));
	if (Number.isNaN(time))
		throw new CipherError(400, "INVALID_ARGUMENT", "Default:InvalidArgument");
	return new Date(time).toISOString();
};

export const createLicense = async (body: any) => {
	const channel = await getChannel(body?.cipherChannelRid ?? "");
	if (!channel) throw notFound("Default:NotFound");
	await requireWrite(channel.rid);
	const name =
		typeof body.cipherLicenseName === "string"
			? body.cipherLicenseName.trim()
			: "";
	if (!name)
		throw new CipherError(400, "INVALID_ARGUMENT", "Bellaso:IllegalName", {
			name,
		});
	if (illegalName(name))
		throw new CipherError(400, "INVALID_ARGUMENT", "Bellaso:IllegalName", {
			name,
		});
	const permits = checkPermits(body.permits);
	const expiration = checkExpiration(body.expiration);
	if (
		resources.some(
			(item) =>
				item.parent === channel.parentRid &&
				item.name.toLowerCase() === name.toLowerCase(),
		)
	)
		throw new CipherError(409, "CONFLICT", "Bellaso:DuplicateName", { name });
	const rid = `${LICENSE_PREFIX}${crypto.randomUUID()}`;
	await pg`insert into cipher_licenses (rid, channel_rid, name, permits, expiration, editors_can_move, created_by)
		values (${rid}, ${channel.rid}, ${name}, ${permits}, ${expiration}, ${body.licenseEditorsCanMoveBtwnProjects === true}, ${me.id})`;
	const stamp = new Date().toISOString();
	resources.push({
		rid,
		name,
		type: "cipher-license",
		parent: channel.parentRid,
		createdBy: me.id,
		createdAt: stamp,
		updatedAt: stamp,
	});
	scheduleFlush();
	return rid;
};

export const editLicense = async (body: any) => {
	const license = await getLicense(body?.cipherLicenseRid ?? "");
	if (!license) throw notFound("Default:NotFound");
	await requireWrite(license.rid);
	const permits = checkPermits(body.permits);
	const expiration = checkExpiration(body.expiration);
	await pg`update cipher_licenses set permits = ${permits}, expiration = ${expiration} where rid = ${license.rid}`;
	const resource = byRid(license.rid);
	if (resource) resource.updatedAt = new Date().toISOString();
	scheduleFlush();
};

export const revokeLicense = async (rid: string) => {
	const license = await getLicense(rid);
	if (!license) throw notFound("Default:NotFound");
	await requireWrite(rid);
	await pg`delete from cipher_licenses where rid = ${rid}`;
	removeResource(rid);
};

export const namedLicenseView = async (license: License) => {
	const channel = await getChannel(license.channelRid);
	return {
		cipherLicense: licenseView(license),
		name: license.name,
		cipherType: channel?.cipherType,
	};
};

const resetSeconds = (permit: Permit) =>
	permit.rateLimitedRequestPermit.rateLimitResetPeriod || DEFAULT_RESET_SECONDS;

const userPermit = (license: License, requestType: RequestType) =>
	license.permits.find(
		(permit) =>
			permit.type === "rateLimitedRequestPermit" &&
			permit.rateLimitedRequestPermit.requestType === requestType,
	);

type Usage = { count: number; lastResetTime: string };

const usageOf = async (
	licenseRid: string,
	requestType: RequestType,
	period: number,
): Promise<Usage | undefined> => {
	const rows =
		await pg`select count, last_reset_time from cipher_usage where license_rid = ${licenseRid} and user_id = ${me.id} and request_type = ${requestType}`;
	const row = rows[0];
	if (!row) return undefined;
	const last = iso(row.last_reset_time);
	if (Date.parse(last) + period * 1000 <= Date.now()) return undefined;
	return { count: row.count, lastResetTime: last };
};

export const requestCount = async (
	licenseRid: string,
	requestType: RequestType,
) => {
	const license = await getLicense(licenseRid);
	if (!license) throw notFound("Default:NotFound");
	const permit = userPermit(license, requestType);
	if (!permit) return undefined;
	return usageOf(licenseRid, requestType, resetSeconds(permit));
};

export const rateLimitsForChannel = async (
	channelRid: string,
	requestType: RequestType,
) => {
	const limits: Record<string, unknown> = {};
	if (!(await getChannel(channelRid))) return limits;
	for (const license of await licensesOf(channelRid)) {
		if (isExpired(license)) continue;
		const permit = userPermit(license, requestType);
		if (!permit) continue;
		const limit = permit.rateLimitedRequestPermit.rateLimit;
		if (limit === null || limit === undefined) {
			limits[license.rid] = {
				type: "rateLimitUnlimited",
				rateLimitUnlimited: {},
			};
			continue;
		}
		const usage = await usageOf(license.rid, requestType, resetSeconds(permit));
		limits[license.rid] = {
			type: "rateLimitCount",
			rateLimitCount: { remaining: Math.max(0, limit - (usage?.count ?? 0)) },
		};
	}
	return limits;
};

const consume = async (
	channel: Channel,
	requestType: RequestType,
	amount: number,
) => {
	if (channel.compromised) return "the cipher channel is marked as compromised";
	let denied = "no active cipher license permits this operation";
	for (const license of await licensesOf(channel.rid)) {
		if (isExpired(license)) continue;
		const permit = userPermit(license, requestType);
		if (!permit) continue;
		const limit = permit.rateLimitedRequestPermit.rateLimit;
		const period = resetSeconds(permit);
		const usage = await usageOf(license.rid, requestType, period);
		const used = usage?.count ?? 0;
		if (limit !== null && limit !== undefined && used + amount > limit) {
			denied = "the rate limit of the cipher license was exceeded";
			continue;
		}
		await pg`insert into cipher_usage (license_rid, user_id, request_type, count, last_reset_time)
			values (${license.rid}, ${me.id}, ${requestType}, ${amount}, now())
			on conflict (license_rid, user_id, request_type) do update set
				count = case when ${usage ? 1 : 0} = 1 then cipher_usage.count + ${amount} else ${amount} end,
				last_reset_time = case when ${usage ? 1 : 0} = 1 then cipher_usage.last_reset_time else now() end`;
		return undefined;
	}
	return denied;
};

const aesKey = (key: StoredKey) => Buffer.from(key.key as string, "base64");

const seal = (channel: Channel, plain: string) => {
	const key = channel.encryptionKey;
	if (channel.cipherType === "SHA_256_V1" || channel.cipherType === "SHA_512_V1")
		return createHmac(
			channel.cipherType === "SHA_256_V1" ? "sha256" : "sha512",
			key.pepperSecret as string,
		)
			.update(plain)
			.digest("hex");
	if (channel.cipherType === "AES_GCM_SIV_V1") {
		const nonce = randomBytes(12);
		const cipher = createCipheriv("aes-256-gcm", aesKey(key), nonce);
		const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
		return Buffer.concat([nonce, body, cipher.getAuthTag()]).toString(
			"base64url",
		);
	}
	const material = aesKey(key);
	const macKey = material.subarray(0, 32);
	const encKey = material.subarray(32);
	const iv = createHmac("sha256", macKey)
		.update(plain, "utf8")
		.digest()
		.subarray(0, 16);
	const cipher = createCipheriv("aes-256-ctr", encKey, iv);
	return Buffer.concat([
		iv,
		cipher.update(plain, "utf8"),
		cipher.final(),
	]).toString("base64url");
};

const open = (channel: Channel, token: string) => {
	const key = channel.decryptionKey ?? channel.encryptionKey;
	const raw = Buffer.from(token, "base64url");
	if (channel.cipherType === "AES_GCM_SIV_V1") {
		if (raw.length < 28) throw new Error("malformed cipher text");
		const decipher = createDecipheriv(
			"aes-256-gcm",
			aesKey(key),
			raw.subarray(0, 12),
		);
		decipher.setAuthTag(raw.subarray(raw.length - 16));
		return Buffer.concat([
			decipher.update(raw.subarray(12, raw.length - 16)),
			decipher.final(),
		]).toString("utf8");
	}
	if (raw.length < 16) throw new Error("malformed cipher text");
	const material = aesKey(key);
	const iv = raw.subarray(0, 16);
	const decipher = createDecipheriv("aes-256-ctr", material.subarray(32), iv);
	const plain = Buffer.concat([
		decipher.update(raw.subarray(16)),
		decipher.final(),
	]);
	const expected = createHmac("sha256", material.subarray(0, 32))
		.update(plain)
		.digest()
		.subarray(0, 16);
	if (!timingSafeEqual(expected, iv)) throw new Error("authentication failed");
	return plain.toString("utf8");
};

export const wrap = (channelRid: string, token: string) =>
	`CIPHER::${channelRid}::${token}::CIPHER`;

const WRAPPED = /^(?:CIPHER|BELLASO)::(ri\.bellaso\.[^:]+)::([^:]*)::(?:CIPHER|BELLASO)$/;

export const bulkEncrypt = async (body: any) => {
	const failure = (reasonForFailure: string) => ({
		bulkEncryptionResult: {
			type: "failedBulkEncryption",
			failedBulkEncryption: { reasonForFailure },
		},
	});
	const channel = await getChannel(body?.cipherChannelRid ?? "");
	if (!channel) return failure("cipher channel not found");
	if (channel.cipherType === "IMAGE_SCRAMBLING_V1")
		return failure("image channels cannot encrypt strings");
	await requireWrite(channel.rid);
	const strings: string[] = Array.isArray(body.stringsToEncrypt)
		? body.stringsToEncrypt
		: [];
	const denied = await consume(channel, "ENCRYPT", strings.length);
	if (denied) return failure(denied);
	const map: Record<string, string> = {};
	for (const plain of strings) map[plain] = wrap(channel.rid, seal(channel, plain));
	return {
		bulkEncryptionResult: {
			type: "successfulBulkEncryption",
			successfulBulkEncryption: { plainTextToEncryptedString: map },
		},
	};
};

export const bulkDecrypt = async (body: any, allowed: (channelRid: string) => Promise<boolean> = async () => true) => {
	const strings: string[] = Array.isArray(body?.stringsToDecrypt)
		? body.stringsToDecrypt
		: [];
	const results: Record<string, unknown> = {};
	const fail = (text: string, reasonForFailure: string) => {
		results[text] = {
			type: "failedDecryption",
			failedDecryption: { reasonForFailure },
		};
	};
	for (const text of strings) {
		const match = WRAPPED.exec(text);
		if (!match) {
			fail(text, "value is not a cipher text");
			continue;
		}
		const channel = (await allowed(match[1])) ? await getChannel(match[1]) : undefined;
		if (!channel) {
			fail(text, "cipher channel not found");
			continue;
		}
		if (
			channel.cipherType === "SHA_256_V1" ||
			channel.cipherType === "SHA_512_V1" ||
			channel.cipherType === "IMAGE_SCRAMBLING_V1"
		) {
			fail(text, "this cipher channel cannot decrypt strings");
			continue;
		}
		const denied = await consume(channel, "DECRYPT", 1);
		if (denied) {
			fail(text, denied);
			continue;
		}
		try {
			results[text] = {
				type: "successfulDecryption",
				successfulDecryption: { decryptedString: open(channel, match[2]) },
			};
		} catch {
			fail(text, "cipher text could not be decrypted");
		}
	}
	return { cipherTextToDecryptionResult: results };
};

type ImageSelectionRequest = {
	cipherChannelRid?: string;
	image?: string;
	selections?: ({ cipherChannelRid?: string } & Record<string, unknown>)[];
};

const imageSelectionDenial = async (rid: string) => {
	const channel = await getChannel(rid);
	if (!channel || channel.cipherType !== "IMAGE_SCRAMBLING_V1")
		return "CIPHER_CHANNEL_DOES_NOT_SUPPORT_IMAGERY";
	if (channel.compromised || !channel.decryptionKey)
		return "CIPHER_CHANNEL_DOES_NOT_SUPPORT_DECRYPTION";
	const denied = await consume(channel, "DECRYPT", 1);
	if (!denied) return undefined;
	return denied === "the rate limit of the cipher license was exceeded"
		? "RATE_LIMIT_REACHED"
		: "NO_CIPHER_LICENSE_FOR_DECRYPTION";
};

export const decryptSelections = async (body?: ImageSelectionRequest) => {
	const selections = Array.isArray(body?.selections) ? body.selections : [];
	const selectionResults = [];
	for (const selection of selections) {
		const reason = await imageSelectionDenial(selection?.cipherChannelRid ?? body?.cipherChannelRid ?? "");
		selectionResults.push({
			selection,
			decryptionStatus: reason
				? { type: "failure", failure: { reason } }
				: { type: "success", success: {} },
		});
	}
	return { decryptedImage: body?.image ?? "", selectionResults };
};
