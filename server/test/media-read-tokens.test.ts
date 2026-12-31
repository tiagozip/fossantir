import { expect, test } from "bun:test";
import { issueReadToken, readTokenValid } from "../lib/media-tokens";
import { byRid } from "../lib/store";
import mio from "../services/mio";
import mioTiling from "../services/mio-tiling";

const call = async (
	service: typeof mio,
	method: string,
	path: string,
	init: { body?: BodyInit; value?: unknown; headers?: HeadersInit } = {},
) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers: init.headers,
		body:
			init.body ??
			(init.value === undefined ? undefined : JSON.stringify(init.value)),
	});
	const response = await service.handle({
		req,
		url,
		path: url.pathname,
		method,
		body: async () => init.value ?? {},
	});
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};

const upload = async () => {
	const parentRid = "ri.compass.main.folder.proj-demo";
	expect(byRid(parentRid)).toBeDefined();
	const set = await (
		await call(mio, "POST", "/mio/api/media-set", {
			value: { name: "tokens", mediaSchema: {}, parentRid },
		})
	).json();
	const { mediaItemRid } = await (
		await call(
			mio,
			"PUT",
			`/mio/api/media-set/${set.mediaSetRid}/items?mediaItemPath=a.txt`,
			{ body: "hello", headers: { "content-type": "text/plain" } },
		)
	).json();
	return { mediaSetRid: set.mediaSetRid as string, mediaItemRid };
};

test("media reads accept a minted read token and reject a wrong one", async () => {
	const { mediaSetRid, mediaItemRid } = await upload();
	const base = `/mio/api/media-set/${mediaSetRid}/items/${mediaItemRid}`;
	const withToken = (path: string, token: string) =>
		call(mio, "GET", path, { headers: { ReadToken: token } });

	expect((await call(mio, "GET", `${base}/original-file`)).status).toBe(200);

	const minted = await (
		await call(mio, "POST", "/mio/api/media-set/read-tokens", {
			value: { mediaItems: [{ mediaSetRid, mediaItemRid }] },
		})
	).json();
	const token = minted.tokens[mediaSetRid][mediaItemRid];
	expect(typeof token).toBe("string");
	const ok = await withToken(`${base}/original-file`, token);
	expect(ok.status).toBe(200);
	expect(await ok.text()).toBe("hello");

	expect((await withToken(`${base}/original-file`, "forged")).status).toBe(403);
	expect((await withToken(`${base}/info`, `${token.slice(0, -2)}xx`)).status).toBe(
		403,
	);
	const other = await upload();
	expect(
		(await withToken(`${base}/original-file`, issueReadToken(other.mediaSetRid, other.mediaItemRid)))
			.status,
	).toBe(403);
	expect(
		(await withToken(`${base}/original-file`, issueReadToken(mediaSetRid, mediaItemRid, undefined, -1)))
			.status,
	).toBe(403);
	expect(
		(
			await withToken(
				`/mio/api/media-set/${mediaSetRid}/items-by-path/a.txt`,
				"forged",
			)
		).status,
	).toBe(403);
	expect(readTokenValid(token, mediaSetRid, mediaItemRid, "someone-else")).toBe(
		false,
	);

	const batch = await (
		await call(mio, "POST", `/mio/api/media-set/${mediaSetRid}/batch-read-token`, {
			value: {},
		})
	).json();
	expect((await withToken(`${base}/info`, batch)).status).toBe(200);
});

test("signed-url carries a token that the read path accepts", async () => {
	const { mediaSetRid, mediaItemRid } = await upload();
	const signed = await (
		await call(
			mio,
			"GET",
			`/mio/api/media-set/${mediaSetRid}/items/${mediaItemRid}/signed-url`,
		)
	).json();
	const url = new URL(signed.url);
	expect(url.searchParams.get("readToken")).toBeTruthy();
	expect(url.pathname.endsWith("/original-file")).toBe(true);
	const ok = await call(mio, "GET", `${url.pathname}${url.search}`);
	expect(ok.status).toBe(200);
	expect(await ok.text()).toBe("hello");
	url.searchParams.set("readToken", "tampered");
	expect((await call(mio, "GET", `${url.pathname}${url.search}`)).status).toBe(
		403,
	);
});

test("tile reads enforce a presented ReadToken", async () => {
	const { mediaSetRid, mediaItemRid } = await upload();
	const tile = `/mio-tiling/api/media-set-tiling/${mediaSetRid}/items/${mediaItemRid}/tile/0/0/0`;
	const read = (token?: string) =>
		call(mioTiling as typeof mio, "GET", tile, {
			headers: token ? { ReadToken: token } : {},
		});
	expect((await read("forged")).status).toBe(403);
	expect((await read()).status).toBe(200);
	expect((await read(issueReadToken(mediaSetRid, mediaItemRid))).status).toBe(200);
	const batch = (token: string) =>
		call(
			mioTiling as typeof mio,
			"PUT",
			`/mio-tiling/api/media-set-tiling/${mediaSetRid}/items/${mediaItemRid}/tile-batch`,
			{ value: [], headers: { ReadToken: token } },
		);
	expect((await batch("forged")).status).toBe(403);
	expect((await batch(issueReadToken(mediaSetRid))).status).toBe(200);
});
