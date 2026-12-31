import { expect, test } from "bun:test";
import { kvGet, migrate } from "../db";
import blobster from "../services/blobster";

const call = async (method: string, path: string, content?: string, mediaType = "text/plain") => {
	const url = new URL(`http://localhost${path.startsWith("/blobster/api/") ? path : `/blobster/api${path}`}`);
	const req = new Request(url, { method, body: content, headers: { "content-type": mediaType } });
	const response = await blobster.handle({ req, url, path: url.pathname, method, body: async () => (content ? JSON.parse(content) : {}) });
	if (!response) throw new Error(`Unhandled ${path}`);
	return response;
};

test("Blobster ping returns the database check timestamp", async () => {
	const pong = await call("GET", "/blobster/api/ping");
	expect(pong.status).toBe(200);
	expect(Math.abs(Date.now() - Date.parse((await pong.json()).checkedAt))).toBeLessThan(60_000);
});

test("Blobster salt writes, autosaves and duplicates round trip", async () => {
	await migrate();
	const parent = "ri.compass.main.folder.home";
	const upload = await call("POST", `/salt?filename=notes.txt&parent=${parent}`, "hello");
	expect(upload.status).toBe(200);
	const { rid } = await upload.json();
	const result = await call("GET", `/salt/${rid}/metadata`);
	expect(result.status).toBe(200);
	expect(await result.json()).toEqual({ rid, filename: "notes.txt", parent, mediaType: "text/plain", size: 5 });
	const updated = "updated salt file";
	expect((await call("PUT", `/salt/${rid}`, updated)).status).toBe(200);
	expect(await (await call("GET", `/salt/${rid}/token`)).text()).toBe(updated);
	expect((await kvGet<{ base64: string }>("blobster", rid))?.base64).toBe(Buffer.from(updated).toString("base64"));
	const document = `ri.blacksmith.main.document.${crypto.randomUUID()}`;
	const saved = await call(
		"POST",
		`/salt/autosave?filename=autosave&parent=${parent}&rid=${document}`,
		JSON.stringify({ revision: 7 }),
		"application/json",
	);
	expect(saved.status).toBe(200);
	expect(await (await call("GET", `/salt/${document}/token`)).json()).toEqual({ revision: 7 });
	const copy = `ri.blacksmith.main.document.${crypto.randomUUID()}`;
	const duplicate = await call("POST", `/salt/duplicate?filename=copy&parent=${parent}&rid=${copy}&source=${document}`, "");
	expect(duplicate.status).toBe(200);
	expect(await (await call("GET", `/salt/${copy}/token`)).json()).toEqual({ revision: 7 });
	expect(await kvGet("blobster-salt", copy)).toEqual({ revision: 7 });
	expect((await call("PUT", `/salt/${document}`, JSON.stringify({ revision: 8 }), "application/json")).status).toBe(200);
	expect(await (await call("GET", `/salt/${copy}/token`)).json()).toEqual({ revision: 7 });
	expect((await call("GET", "/salt/missing/metadata")).status).toBe(404);
});
