import { expect, test } from "bun:test";
import { byRid } from "../lib/store";
import blobsterService from "./blobster";

test("a compass upload to /salt without a rid creates a typed file the preview app can open", async () => {
	const call = async (url: string, method: string, body?: BodyInit) => {
		const req = new Request(url, {
			method,
			headers: { "content-type": "image/png" },
			body,
		});
		const parsed = new URL(req.url);
		return blobsterService.handle({
			req,
			url: parsed,
			path: parsed.pathname,
			method,
			body: async () => ({}),
		});
	};
	const created = await call(
		"http://localhost/blobster/api/salt?filename=dot.png&parent=ri.compass.main.folder.home",
		"POST",
		new Uint8Array([1, 2, 3]),
	);
	expect(created?.status).toBe(200);
	const rid = (await created?.json())?.rid;
	expect(rid).toMatch(/^ri\.blobster\.main\.image\./);
	expect(byRid(rid)?.type).toBe("blobster-file");
	const token = await call(
		`http://localhost/blobster/api/salt/${rid}/token`,
		"GET",
	);
	expect(new Uint8Array(await token?.arrayBuffer())).toEqual(
		new Uint8Array([1, 2, 3]),
	);
});

test("POST /blobster/api/foundry creates a blob and GET retrieves it", async () => {
	const postReq = new Request("http://localhost/blobster/api/foundry?filename=test.txt", {
		method: "POST",
		headers: {
			"content-type": "text/plain",
		},
		body: "hello world",
	});
	const postUrl = new URL(postReq.url);
	const postCtx = {
		req: postReq,
		url: postUrl,
		path: postUrl.pathname,
		method: "POST",
		body: async () => ({}),
	};

	const postRes = await blobsterService.handle(postCtx);
	expect(postRes).toBeDefined();
	expect(postRes?.status).toBe(200);

	const data = await postRes!.json();
	expect(data.rid).toMatch(/^ri\.blobster\.main\.blob\./);
	expect(data.name).toBe("test.txt");

	const rid = data.rid;

	const getSaltReq = new Request(`http://localhost/blobster/api/salt/${rid}`, {
		method: "GET",
	});
	const getSaltUrl = new URL(getSaltReq.url);
	const getSaltCtx = {
		req: getSaltReq,
		url: getSaltUrl,
		path: getSaltUrl.pathname,
		method: "GET",
		body: async () => ({}),
	};

	const getSaltRes = await blobsterService.handle(getSaltCtx);
	expect(getSaltRes).toBeDefined();
	expect(getSaltRes?.status).toBe(200);
	expect(getSaltRes?.headers.get("content-type")).toBe("text/plain");
	expect(await getSaltRes!.text()).toBe("hello world");

	const getFoundryReq = new Request(`http://localhost/blobster/api/foundry/${rid}`, {
		method: "GET",
	});
	const getFoundryUrl = new URL(getFoundryReq.url);
	const getFoundryCtx = {
		req: getFoundryReq,
		url: getFoundryUrl,
		path: getFoundryUrl.pathname,
		method: "GET",
		body: async () => ({}),
	};

	const getFoundryRes = await blobsterService.handle(getFoundryCtx);
	expect(getFoundryRes).toBeDefined();
	expect(getFoundryRes?.status).toBe(200);
	expect(getFoundryRes?.headers.get("content-type")).toBe("text/plain");
	expect(await getFoundryRes!.text()).toBe("hello world");

	const getUnknownReq = new Request("http://localhost/blobster/api/salt/ri.blobster.main.blob.unknown", {
		method: "GET",
	});
	const getUnknownUrl = new URL(getUnknownReq.url);
	const getUnknownCtx = {
		req: getUnknownReq,
		url: getUnknownUrl,
		path: getUnknownUrl.pathname,
		method: "GET",
		body: async () => ({}),
	};

	const getUnknownRes = await blobsterService.handle(getUnknownCtx);
	expect(getUnknownRes).toBeDefined();
	expect(getUnknownRes?.status).toBe(404);
});
