import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

const privateV4 = (ip: string) => {
	const [a, b] = ip.split(".").map(Number);
	return (
		a === 0 ||
		a === 10 ||
		a === 127 ||
		(a === 100 && b >= 64 && b <= 127) ||
		(a === 169 && b === 254) ||
		(a === 172 && b >= 16 && b <= 31) ||
		(a === 192 && b === 168) ||
		(a === 192 && b === 0) ||
		(a === 198 && (b === 18 || b === 19)) ||
		a >= 224
	);
};

export const isPrivateAddress = (address: string): boolean => {
	const kind = isIP(address);
	if (kind === 4) return privateV4(address);
	if (kind !== 6) return true;
	const lower = address.toLowerCase();
	const dotted = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
	if (dotted) return privateV4(dotted[1]);
	const hex = lower.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
	if (hex) {
		const high = Number.parseInt(hex[1], 16);
		const low = Number.parseInt(hex[2], 16);
		return privateV4(`${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`);
	}
	return lower === "::" || lower === "::1" || /^f[cd]/.test(lower) || /^fe[89ab]/.test(lower) || lower.startsWith("ff");
};

export const privateEgressAllowed = () =>
	["1", "true", "yes"].includes((process.env.FOSSANTIR_CONNECTOR_ALLOW_PRIVATE ?? "").toLowerCase());

export class BlockedEgressError extends Error {}

const blocked = (host: string) =>
	new BlockedEgressError(`blocked private network target ${host}; set FOSSANTIR_CONNECTOR_ALLOW_PRIVATE=1 to allow it`);

export const publicAddress = async (rawHost: string) => {
	const host = rawHost.trim().replace(/^\[|\]$/g, "");
	if (privateEgressAllowed()) return host;
	if (!host) throw blocked("(empty host)");
	const addresses = isIP(host) ? [host] : (await lookup(host, { all: true }).catch(() => [])).map((entry) => entry.address);
	if (!addresses.length || addresses.some(isPrivateAddress)) throw blocked(host);
	return addresses[0];
};

export const assertPublicHost = async (host: string) => {
	await publicAddress(host);
};

export const assertPublicUrl = async (target: string | URL, protocols = ["http:", "https:"]) => {
	const url = new URL(String(target));
	if (!protocols.includes(url.protocol)) throw new BlockedEgressError(`unsupported protocol ${url.protocol}`);
	await assertPublicHost(url.hostname);
	for (const host of url.searchParams.getAll("host")) await assertPublicHost(host);
};
