import {
	createCipheriv,
	createDecipheriv,
	createHash,
	randomBytes,
} from "node:crypto";
import { migrate, pg } from "../db";

export type EncryptedPayload = {
	ciphertext: string;
	iv: string;
	authTag: string;
};

type CredentialRow = {
	scope: string;
	id: string;
	ciphertext: string;
	iv: string;
	auth_tag: string;
	updated_at: Date;
};

let warnedDefaultKey = false;

const keyMaterial = () => {
	const raw = process.env.FOSSANTIR_CREDENTIALS_KEY ?? process.env.FOSSANTIR_SECRET;
	if (!raw && !warnedDefaultKey) {
		warnedDefaultKey = true;
		console.warn("[credentials] FOSSANTIR_CREDENTIALS_KEY and FOSSANTIR_SECRET are unset; using default key");
	}
	return createHash("sha256")
		.update(raw ?? "fossantir-default-credentials-key")
		.digest();
};

export const encryptSecret = <T>(value: T): EncryptedPayload => {
	const iv = randomBytes(12);
	const cipher = createCipheriv("aes-256-gcm", keyMaterial(), iv);
	const ciphertext = Buffer.concat([
		cipher.update(JSON.stringify(value), "utf8"),
		cipher.final(),
	]).toString("base64");
	const authTag = cipher.getAuthTag().toString("base64");
	return {
		ciphertext,
		iv: iv.toString("base64"),
		authTag,
	};
};

export const decryptSecret = <T>(payload: EncryptedPayload): T => {
	const decipher = createDecipheriv(
		"aes-256-gcm",
		keyMaterial(),
		Buffer.from(payload.iv, "base64"),
	);
	decipher.setAuthTag(Buffer.from(payload.authTag, "base64"));
	const plain = Buffer.concat([
		decipher.update(Buffer.from(payload.ciphertext, "base64")),
		decipher.final(),
	]).toString("utf8");
	return JSON.parse(plain) as T;
};

const byScope = new Map<string, Map<string, unknown>>();

const scopeMap = (scope: string) => {
	let map = byScope.get(scope);
	if (!map) {
		map = new Map<string, unknown>();
		byScope.set(scope, map);
	}
	return map;
};

export const loadCredentials = async () => {
	await migrate();
	const rows =
		(await pg`select scope, id, ciphertext, iv, auth_tag, updated_at from encrypted_credentials`) as CredentialRow[];
	byScope.clear();
	for (const row of rows) {
		try {
			const value = decryptSecret({
				ciphertext: row.ciphertext,
				iv: row.iv,
				authTag: row.auth_tag,
			});
			scopeMap(row.scope).set(row.id, value);
		} catch {}
	}
};

await loadCredentials();

export const getCredential = <T>(scope: string, id: string): T | undefined =>
	byScope.get(scope)?.get(id) as T | undefined;

export const listCredentials = <T>(
	scope: string,
): Array<{ id: string; value: T }> =>
	[...(byScope.get(scope)?.entries() ?? [])].map(([id, value]) => ({
		id,
		value: value as T,
	}));

export const putCredential = async <T>(
	scope: string,
	id: string,
	value: T,
): Promise<void> => {
	scopeMap(scope).set(id, value);
	const { ciphertext, iv, authTag } = encryptSecret(value);
	await pg`
		insert into encrypted_credentials (scope, id, ciphertext, iv, auth_tag, updated_at)
		values (${scope}, ${id}, ${ciphertext}, ${iv}, ${authTag}, now())
		on conflict (scope, id) do update set
			ciphertext = excluded.ciphertext,
			iv = excluded.iv,
			auth_tag = excluded.auth_tag,
			updated_at = now()
	`;
};

export const deleteCredential = async (
	scope: string,
	id: string,
): Promise<void> => {
	byScope.get(scope)?.delete(id);
	await pg`delete from encrypted_credentials where scope = ${scope} and id = ${id}`;
};

export const rawCredentialRow = async (scope: string, id: string) => {
	const rows =
		(await pg`select scope, id, ciphertext, iv, auth_tag from encrypted_credentials where scope = ${scope} and id = ${id}`) as CredentialRow[];
	return rows[0] ?? null;
};

export const readCredential = async <T>(scope: string, id: string): Promise<T | undefined> => {
	const row = await rawCredentialRow(scope, id);
	if (!row) return undefined;
	return decryptSecret<T>({ ciphertext: row.ciphertext, iv: row.iv, authTag: row.auth_tag });
};
