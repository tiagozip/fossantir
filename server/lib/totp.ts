import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const STEP_SECONDS = 30;
export const DIGITS = 6;
export const WINDOW = 1;

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export const base32Encode = (bytes: Uint8Array) => {
	let bits = 0;
	let value = 0;
	let out = "";
	for (const byte of bytes) {
		value = ((value << 8) | byte) & 0xffff;
		bits += 8;
		while (bits >= 5) {
			out += ALPHABET[(value >>> (bits - 5)) & 31];
			bits -= 5;
		}
	}
	if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
	return out;
};

export const base32Decode = (text: string) => {
	const clean = text.replace(/[\s=]/g, "").toUpperCase();
	let bits = 0;
	let value = 0;
	const out: number[] = [];
	for (const char of clean) {
		const index = ALPHABET.indexOf(char);
		if (index < 0) throw new Error(`invalid base32 character: ${char}`);
		value = ((value << 5) | index) & 0xffff;
		bits += 5;
		if (bits >= 8) {
			out.push((value >>> (bits - 8)) & 0xff);
			bits -= 8;
		}
	}
	return Uint8Array.from(out);
};

export const generateSecret = () => base32Encode(randomBytes(20));

export const hotp = (secret: Uint8Array, counter: number, digits = DIGITS) => {
	const message = Buffer.alloc(8);
	message.writeBigUInt64BE(BigInt(counter));
	const digest = createHmac("sha1", secret).update(message).digest();
	const offset = digest[digest.length - 1] & 0xf;
	const binary = digest.readUInt32BE(offset) & 0x7fffffff;
	return String(binary % 10 ** digits).padStart(digits, "0");
};

export const stepAt = (timeMs: number) => Math.floor(timeMs / 1000 / STEP_SECONDS);

export const totpAt = (secret: Uint8Array, timeMs: number) => hotp(secret, stepAt(timeMs));

export const matchTotp = (
	secret: Uint8Array,
	code: string,
	{ now = Date.now(), window = WINDOW, after = Number.NEGATIVE_INFINITY } = {},
) => {
	if (!new RegExp(`^\\d{${DIGITS}}$`).test(code)) return undefined;
	const given = Buffer.from(code);
	const current = stepAt(now);
	for (let offset = -window; offset <= window; offset++) {
		const step = current + offset;
		if (step <= after) continue;
		const expected = Buffer.from(hotp(secret, step));
		if (timingSafeEqual(expected, given)) return step;
	}
	return undefined;
};

export const otpauthUri = ({ issuer, account, secret }: { issuer: string; account: string; secret: string }) => {
	const label = encodeURIComponent(`${issuer}:${account}`);
	return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${DIGITS}&period=${STEP_SECONDS}`;
};
