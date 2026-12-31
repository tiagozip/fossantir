import { createSign } from "node:crypto";
import { ConfigError, text } from "./core";
import { httpJson } from "./http";

type ServiceAccount = {
	client_email: string;
	private_key: string;
	token_uri?: string;
};

const cache = new Map<string, { token: string; expires: number }>();

const b64url = (value: Buffer | string) =>
	Buffer.from(value).toString("base64url");

export const signJwt = (
	privateKey: string,
	claims: Record<string, unknown>,
	header: Record<string, unknown> = { alg: "RS256", typ: "JWT" },
) => {
	const input = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(claims))}`;
	const signature = createSign("RSA-SHA256").update(input).sign(privateKey);
	return `${input}.${b64url(signature)}`;
};

export const googleToken = async (
	config: Record<string, unknown>,
	scope: string,
) => {
	const direct = text(config, "accessToken");
	if (direct) return direct;
	const raw = text(config, "serviceAccountKey");
	if (!raw) throw new ConfigError("set config.accessToken or config.serviceAccountKey");
	let account: ServiceAccount;
	try {
		account = JSON.parse(raw) as ServiceAccount;
	} catch {
		throw new ConfigError("config.serviceAccountKey must be the service account json");
	}
	if (!account.client_email || !account.private_key)
		throw new ConfigError("service account key needs client_email and private_key");
	const tokenUri = text(config, "tokenUri") || account.token_uri || "https://oauth2.googleapis.com/token";
	const key = `${account.client_email}|${scope}|${tokenUri}`;
	const cached = cache.get(key);
	if (cached && cached.expires > Date.now() + 60000) return cached.token;
	const iat = Math.floor(Date.now() / 1000);
	const assertion = signJwt(account.private_key, {
		iss: account.client_email,
		scope,
		aud: tokenUri,
		iat,
		exp: iat + 3600,
	});
	const response = await httpJson<{ access_token?: string; expires_in?: number }>(
		tokenUri,
		{
			method: "POST",
			headers: { "content-type": "application/x-www-form-urlencoded" },
			body: new URLSearchParams({
				grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
				assertion,
			}),
		},
	);
	if (!response.access_token) throw new Error("token endpoint returned no access_token");
	cache.set(key, {
		token: response.access_token,
		expires: Date.now() + (response.expires_in ?? 3600) * 1000,
	});
	return response.access_token;
};
