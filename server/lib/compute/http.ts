import { join } from "node:path";

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;
const hooks: { fetch: Fetch } = {
	fetch: (input, init) => fetch(input, init),
};

export const setComputeFetch = (next?: Fetch) => {
	hooks.fetch = next ?? ((input, init) => fetch(input, init));
};

export const computeFetch: Fetch = (input, init) => hooks.fetch(input, init);

export const requestJson = async (
	provider: string,
	url: string,
	init: RequestInit = {},
) => {
	const response = await computeFetch(url, {
		...init,
		headers: { "content-type": "application/json", ...init.headers },
	});
	const text = await response.text();
	if (!response.ok)
		throw new Error(
			`${provider} answered ${response.status} for ${init.method ?? "GET"} ${new URL(url).pathname}: ${text.slice(0, 300)}`,
		);
	if (!text) return {};
	try {
		return JSON.parse(text) as unknown;
	} catch {
		throw new Error(`${provider} returned a non-JSON body`);
	}
};

export const env = (name: string) => process.env[name]?.trim() || undefined;

export const remoteDir = join(import.meta.dir, "remote");
