import { kvGet, kvSet } from "../db";
import { getToken, sha256 } from "./accounts";
import { currentUser } from "./current-user";
import { decryptSecret, encryptSecret, type EncryptedPayload } from "./credentials";
import { issueShortLivedToken } from "../services/multipass";

const TTL_SECONDS = 12 * 3600;
const REUSE_MARGIN_MS = 3600 * 1000;

type Issued = { tokenId: string; token: string };

const usable = async (issued: Issued | undefined) => {
	if (!issued) return undefined;
	const row = await getToken(issued.tokenId);
	if (row?.state !== "ENABLED" || row.expiresAt - Date.now() < REUSE_MARGIN_MS) return undefined;
	return issued;
};

export const gitTokenFor = async (scope: string) => {
	const key = `${currentUser().id}:${scope}`;
	const payload = await kvGet<EncryptedPayload>("code-tokens", key);
	const existing = await usable(payload ? decryptSecret<Issued>(payload) : undefined);
	if (existing) return existing.token;
	const { id, accessToken } = await issueShortLivedToken(`git ${scope}`, TTL_SECONDS, currentUser().id, "code-git");
	await kvSet("code-tokens", key, encryptSecret({ tokenId: id, token: accessToken }));
	return accessToken;
};

export type StoredSecret = {
	token: string;
	userId: string;
	repositoryRid?: string;
	projectRids?: string[];
	thirdPartyApplicationRids?: string[];
	capabilities?: string[];
};

const secretKey = (secret: string) => `${currentUser().id}:${sha256(secret)}`;

export const stashToken = (secret: string, value: StoredSecret) =>
	kvSet("code-token-secrets", secretKey(secret), encryptSecret(value));

export const retrieveStashed = async (secret: string) => {
	const payload = await kvGet<EncryptedPayload>("code-token-secrets", secretKey(secret));
	if (!payload) return undefined;
	const value = decryptSecret<StoredSecret>(payload);
	if (value.userId !== currentUser().id) return undefined;
	return value;
};

