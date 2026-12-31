import { permissionDenied } from "./conjure";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { signingKey } from "./accounts";
import { currentUser } from "./current-user";

const READ_TOKEN_SECONDS = 3600;
const key = await signingKey();

const sign = (payload: string) =>
	createHmac("sha256", key).update(`media-read:${payload}`).digest("base64url");

export const ANY_ITEM = "*";

export const issueReadToken = (
	mediaSetRid: string,
	mediaItemRid: string = ANY_ITEM,
	userId = currentUser().id,
	seconds = READ_TOKEN_SECONDS,
	purpose = "read",
) => {
	const payload = Buffer.from(
		JSON.stringify({
			p: purpose,
			s: mediaSetRid,
			i: mediaItemRid,
			u: userId,
			e: Date.now() + seconds * 1000,
			n: randomBytes(8).toString("base64url"),
		}),
	).toString("base64url");
	return `${payload}.${sign(payload)}`;
};

export const readTokenValid = (
	value: string,
	mediaSetRid: string,
	mediaItemRid: string,
	userId = currentUser().id,
	purpose = "read",
) => {
	const [payload, signature] = value.split(".");
	if (!payload || !signature) return false;
	const expected = Buffer.from(sign(payload));
	const given = Buffer.from(signature);
	if (expected.length !== given.length || !timingSafeEqual(expected, given))
		return false;
	try {
		const claims = JSON.parse(Buffer.from(payload, "base64url").toString());
		return (
			(claims.p ?? "read") === purpose &&
			claims.s === mediaSetRid &&
			(claims.i === ANY_ITEM || claims.i === mediaItemRid) &&
			claims.u === userId &&
			typeof claims.e === "number" &&
			claims.e > Date.now()
		);
	} catch {
		return false;
	}
};

export const presentedReadToken = (req: Request) =>
	req.headers.get("readtoken") ??
	new URL(req.url).searchParams.get("readToken") ??
	undefined;

export const readTokenDenied = (
	req: Request,
	mediaSetRid: string,
	mediaItemRid: string,
	errorName: string,
) => {
	const presented = presentedReadToken(req);
	if (presented === undefined) return undefined;
	if (readTokenValid(presented, mediaSetRid, mediaItemRid)) return undefined;
	return permissionDenied(errorName);
};
