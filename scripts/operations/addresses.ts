import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "../..");
const SHELLS = join(ROOT, "server/shells");

export const addressOf = (url: string) =>
	url.startsWith("/") ? url.replace(/\/$/, "") : new URL(url.replace(/^wss?:/, "https:")).pathname.replace(/\/$/, "");

export const addressesIn = (html: string) => {
	const found: Record<string, string> = {};
	const text = html.replaceAll("&quot;", '"').replaceAll("&amp;", "&");
	for (const [, key, url] of text.matchAll(/"([A-Za-z0-9_-]+)":"((?:https:\/\/foundry\.example\.com)?\/[^"]*\/api)\/?"/g)) found[key] = url;
	return found;
};

export const endpoints: Record<string, string> = JSON.parse(
	readFileSync(join(ROOT, "docs/reference/endpoints.json"), "utf8"),
).endpoints;

const shellAddresses: Record<string, string> = {};
for (const file of readdirSync(SHELLS).filter((f) => f.endsWith(".html")).sort())
	Object.assign(shellAddresses, addressesIn(readFileSync(join(SHELLS, file), "utf8")));

const known = new Set(Object.values(endpoints).map(addressOf));
for (const [key, url] of Object.entries(shellAddresses))
	if (!known.has(addressOf(url))) {
		known.add(addressOf(url));
		endpoints[key] ??= url;
	}

export const addresses = Object.fromEntries(
	Object.entries({ ...shellAddresses, ...endpoints }).map(([key, url]) => [key, addressOf(url)]),
);
