import { expect, test } from "bun:test";
import {
	chunkFetchFor,
	chunkFetchSetup,
	isLoopbackHost,
} from "../lib/chunk-fetch";

const env = {
	FOSSANTIR_FETCH_HOST: "capture-host",
	FOSSANTIR_FETCH_ORIGIN: "https://upstream.example.com",
	FOSSANTIR_FETCH_TOKEN_PATH: "/opt/foundry-pull/har/.token",
};

const request = (host: string, headers: Record<string, string> = {}) =>
	new Request(`http://${host}/assets/x`, { headers: { host, ...headers } });
const peer = (address: string | null) => ({
	requestIP: () => (address ? { address } : null),
});

test("chunk fetch stays off unless all three variables are set", () => {
	expect(chunkFetchSetup({})).toMatchObject({ enabled: false, configured: false });
	expect(
		chunkFetchSetup({ ...env, FOSSANTIR_FETCH_TOKEN_PATH: undefined }),
	).toMatchObject({ enabled: false, configured: false });
	expect(chunkFetchSetup(env)).toMatchObject({ enabled: true });
});

test("chunk fetch refuses a deployment that looks public", () => {
	for (const extra of [
		{ FOSSANTIR_PUBLIC_URL: "https://foundry.example.com" },
		{ FOSSANTIR_PUBLIC_URL: "http://10.0.0.5:5173" },
		{ FOSSANTIR_PUBLIC_URL: "not a url" },
		{ FOSSANTIR_TRUST_PROXY: "1" },
	]) {
		const setup = chunkFetchSetup({ ...env, ...extra });
		expect(setup).toMatchObject({ enabled: false, configured: true });
	}
	expect(
		chunkFetchSetup({ ...env, FOSSANTIR_PUBLIC_URL: "http://localhost:5173" }),
	).toMatchObject({ enabled: true });
});

test("chunk fetch refuses values that could reach the ssh command line", () => {
	for (const extra of [
		{ FOSSANTIR_FETCH_HOST: "-oProxyCommand=id" },
		{ FOSSANTIR_FETCH_HOST: "a b" },
		{ FOSSANTIR_FETCH_TOKEN_PATH: "/tmp/t; rm -rf ~" },
		{ FOSSANTIR_FETCH_TOKEN_PATH: "$(id)" },
		{ FOSSANTIR_FETCH_ORIGIN: "http://example.com" },
		{ FOSSANTIR_FETCH_ORIGIN: "https://example.com/path" },
		{ FOSSANTIR_FETCH_ORIGIN: "https://example.com;id" },
	])
		expect(chunkFetchSetup({ ...env, ...extra })).toMatchObject({
			enabled: false,
			configured: true,
		});
});

test("chunk fetch only serves requests from the loopback interface", () => {
	const setup = chunkFetchSetup(env);
	expect(chunkFetchFor(setup, request("localhost:5173"), peer("127.0.0.1"))).toBeDefined();
	expect(chunkFetchFor(setup, request("127.0.0.1:5173"), peer("::1"))).toBeDefined();
	expect(chunkFetchFor(setup, request("localhost:5173"), peer("203.0.113.9"))).toBeUndefined();
	expect(chunkFetchFor(setup, request("localhost:5173"), peer(null))).toBeUndefined();
	expect(chunkFetchFor(setup, request("localhost:5173"))).toBeUndefined();
	expect(chunkFetchFor(setup, request("foundry.example.com"), peer("127.0.0.1"))).toBeUndefined();
	expect(
		chunkFetchFor(setup, request("localhost:5173", { "x-forwarded-for": "198.51.100.2" }), peer("127.0.0.1")),
	).toBeUndefined();
	expect(
		chunkFetchFor(setup, request("localhost:5173", { forwarded: "for=198.51.100.2" }), peer("127.0.0.1")),
	).toBeUndefined();
	expect(chunkFetchFor(chunkFetchSetup({}), request("localhost"), peer("127.0.0.1"))).toBeUndefined();
	expect(isLoopbackHost("[::1]:5173")).toBe(true);
	expect(isLoopbackHost("localhost.evil.com")).toBe(false);
});
