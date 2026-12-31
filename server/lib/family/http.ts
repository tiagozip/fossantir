import { assertPublicUrl } from "../egress";

export type HttpInit = RequestInit & {
	timeoutMs?: number;
	retries?: number;
	guard?: boolean;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const httpRequest = async (url: string, init: HttpInit = {}) => {
	const { timeoutMs = 30000, retries = 2, guard = true, ...rest } = init;
	if (guard) await assertPublicUrl(url);
	let attempt = 0;
	while (true) {
		try {
			const response = await fetch(url, {
				...rest,
				redirect: "manual",
				signal: AbortSignal.timeout(timeoutMs),
			});
			if (
				(response.status === 429 || response.status >= 500) &&
				attempt < retries
			) {
				const wait = Number(response.headers.get("retry-after")) * 1000;
				await response.arrayBuffer();
				await sleep(
					Number.isFinite(wait) && wait > 0
						? Math.min(wait, 5000)
						: 150 * 2 ** attempt,
				);
				attempt++;
				continue;
			}
			return response;
		} catch (e) {
			if (attempt >= retries) throw e;
			await sleep(150 * 2 ** attempt);
			attempt++;
		}
	}
};

export const httpText = async (url: string, init: HttpInit = {}) => {
	const response = await httpRequest(url, init);
	const body = await response.text();
	if (!response.ok)
		throw new Error(`http ${response.status}: ${body.trim().slice(0, 300)}`);
	return body;
};

export const httpJson = async <T>(url: string, init: HttpInit = {}) => {
	const body = await httpText(url, {
		...init,
		headers: { accept: "application/json", ...(init.headers ?? {}) },
	});
	try {
		return JSON.parse(body) as T;
	} catch {
		throw new Error(`invalid json response: ${body.slice(0, 200)}`);
	}
};

export const httpBytes = async (url: string, init: HttpInit = {}) => {
	const response = await httpRequest(url, init);
	if (!response.ok) {
		const body = await response.text();
		throw new Error(`http ${response.status}: ${body.trim().slice(0, 300)}`);
	}
	return new Uint8Array(await response.arrayBuffer());
};

export const trimSlash = (value: string) => value.replace(/\/+$/, "");
