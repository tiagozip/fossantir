import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { createPublicKey, createVerify, generateKeyPairSync } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { memoryState, runSource, type SourceSpec, type StreamSpec } from "../lib/saas-engine";
import { parseCsv, parseMultipart, parseNdjson, parseXml } from "../lib/saas-formats";
import { forgetTokens } from "../lib/saas-oauth";
import { signV4 } from "../lib/saas-signing";

type Seen = { method: string; path: string; headers: Record<string, string>; body: string };

let server: ReturnType<typeof Bun.serve>;
let base = "";
let seen: Seen[] = [];
let publicKey = "";
let privateKey = "";

const spec = (stream: Partial<StreamSpec>, modes: SourceSpec["auth"]["modes"] = ["none"]): SourceSpec => ({
	id: "t",
	name: "t",
	description: "t",
	category: "t",
	baseUrl: "{baseUrl}",
	fields: [],
	auth: { default: modes[0], modes, tokenUrl: "{baseUrl}/token" },
	streams: ["s"],
	stream: () => ({ path: "/csv", ...stream }),
});

const cfg = (extra: Record<string, unknown> = {}) => ({ baseUrl: base, backoffMs: 1, ...extra });

beforeAll(() => {
	process.env.FOSSANTIR_CONNECTOR_ALLOW_PRIVATE = "1";
	const pair = generateKeyPairSync("rsa", {
		modulusLength: 2048,
		publicKeyEncoding: { type: "spki", format: "pem" },
		privateKeyEncoding: { type: "pkcs8", format: "pem" },
	});
	publicKey = pair.publicKey;
	privateKey = pair.privateKey;
	server = Bun.serve({
		port: 0,
		hostname: "127.0.0.1",
		fetch: async (req) => {
			const url = new URL(req.url);
			const body = await req.text();
			seen.push({ method: req.method, path: url.pathname, headers: Object.fromEntries(req.headers), body });
			switch (url.pathname) {
				case "/csv":
					return new Response('id,name,note\n1,"Smith, J",ok\n2,Lee,"say ""hi"""\n', {
						headers: { "content-type": "text/csv; charset=utf-8" },
					});
				case "/xml":
					return new Response(
						'<?xml version="1.0"?><feed xmlns:d="x"><d:entry id="1"><d:name>A &amp; B</d:name></d:entry><d:entry id="2"><d:name>C</d:name></d:entry></feed>',
						{ headers: { "content-type": "application/atom+xml" } },
					);
				case "/ndjson":
					return new Response('{"id":1}\n{"id":2}\n', { headers: { "content-type": "application/x-ndjson" } });
				case "/multipart":
					return new Response(
						'--BOUND\r\nContent-Type: application/json\r\n\r\n{"id":1,"name":"a"}\r\n--BOUND\r\nContent-Type: application/json\r\n\r\n{"id":2,"name":"b"}\r\n--BOUND--\r\n',
						{ headers: { "content-type": 'multipart/mixed; boundary="BOUND"' } },
					);
				case "/echo":
					return Response.json({ rows: [{ type: req.headers.get("content-type")?.split(";")[0], body }] });
				case "/token": {
					const form = Object.fromEntries(new URLSearchParams(body));
					const [h, p, sig] = (form.assertion ?? "").split(".");
					const ok = createVerify("RSA-SHA256").update(`${h}.${p}`).verify(createPublicKey(publicKey), Buffer.from(sig ?? "", "base64url"));
					const claims = JSON.parse(Buffer.from(p ?? "e30", "base64url").toString());
					if (form.grant_type !== "urn:ietf:params:oauth:grant-type:jwt-bearer" || !ok || claims.iss !== "svc@x.iam" || claims.scope !== "sheets")
						return Response.json({ error: "invalid_grant" }, { status: 400 });
					return Response.json({ access_token: "jwt-acc", expires_in: 3600 });
				}
				case "/secured":
					return req.headers.get("authorization") === "Bearer jwt-acc"
						? Response.json({ rows: [{ id: 1 }] })
						: new Response("no", { status: 401 });
				case "/signed":
					return Response.json({ rows: [{ auth: req.headers.get("authorization"), date: req.headers.get("x-amz-date") }] });
			}
			return new Response("missing", { status: 404 });
		},
	});
	base = `http://127.0.0.1:${server.port}`;
});

beforeEach(() => {
	seen = [];
	forgetTokens();
});

afterAll(() => {
	server.stop(true);
	delete process.env.FOSSANTIR_CONNECTOR_ALLOW_PRIVATE;
});

test("csv parsing handles quotes, bom, crlf and duplicate headers", () => {
	expect(parseCsv('﻿a,b,a\r\n1,"x,y",3\r\n"q""r",,\r\n')).toEqual([
		{ a: "1", b: "x,y", a_2: "3" },
		{ a: 'q"r', b: "", a_2: "" },
	]);
	expect(parseCsv("a;b\n1;2", ";")).toEqual([{ a: "1", b: "2" }]);
	expect(parseCsv("")).toEqual([]);
});

test("xml parsing strips namespaces, keeps attributes and decodes entities", () => {
	const tree = parseXml('<a:root x="1"><a:item id="1">one &amp; two</a:item><a:item id="2"/><n><![CDATA[<raw>]]></n></a:root>') as {
		root: { "@x": string; item: unknown[]; n: string };
	};
	expect(tree.root["@x"]).toBe("1");
	expect(tree.root.item).toEqual([{ "@id": "1", "#text": "one & two" }, { "@id": "2" }]);
	expect(tree.root.n).toBe("<raw>");
	expect(() => parseXml("<a><b></a>")).toThrow();
});

test("ndjson and multipart parsing", () => {
	expect(parseNdjson('{"a":1}\n\n{"a":2}\n')).toEqual([{ a: 1 }, { a: 2 }]);
	const parts = parseMultipart('--b\r\nContent-Type: text/csv\r\n\r\nx,y\r\n1,2\r\n--b--', "multipart/mixed; boundary=b");
	expect(parts.parts[0].body).toEqual([{ x: "1", y: "2" }]);
	expect(() => parseMultipart("x", "multipart/mixed")).toThrow("boundary");
});

test("a csv response is detected by content type and becomes rows", async () => {
	const result = await runSource(spec({ path: "/csv" }), cfg());
	expect(result.rows).toEqual([
		{ id: "1", name: "Smith, J", note: "ok" },
		{ id: "2", name: "Lee", note: 'say "hi"' },
	]);
});

test("an xml response is read through a record path", async () => {
	const result = await runSource(spec({ path: "/xml", recordPath: "feed.entry" }), cfg());
	expect(result.rows).toEqual([
		{ "@id": "1", name: "A & B" },
		{ "@id": "2", name: "C" },
	]);
});

test("ndjson and multipart responses", async () => {
	expect((await runSource(spec({ path: "/ndjson" }), cfg())).rows).toEqual([{ id: 1 }, { id: 2 }]);
	const multipart = await runSource(spec({ path: "/multipart", recordPath: "parts[*].body" }), cfg());
	expect(multipart.rows).toEqual([{ id: 1, name: "a" }, { id: 2, name: "b" }]);
	await expect(runSource(spec({ path: "/csv", format: "xml" }), cfg())).rejects.toThrow("not valid xml");
});

test("request bodies can be sent as form or multipart", async () => {
	const form = await runSource(
		spec({ path: "/echo", method: "POST", body: { a: "1", b: "x y" }, bodyFormat: "form", recordPath: "rows" }),
		cfg(),
	);
	expect(form.rows[0]).toEqual({ type: "application/x-www-form-urlencoded", body: "a=1&b=x+y" });
	const multi = await runSource(
		spec({
			path: "/echo",
			method: "POST",
			body: { note: "hi", upload: { filename: "a.csv", content: "x,y", type: "text/csv" } },
			bodyFormat: "multipart",
			recordPath: "rows",
		}),
		cfg(),
	);
	expect(multi.rows[0].type).toBe("multipart/form-data");
	expect(String(multi.rows[0].body)).toContain('filename="a.csv"');
	expect(String(multi.rows[0].body)).toContain("x,y");
});

test("aws sigv4 matches the published get-vanilla test vector", () => {
	const headers = signV4({
		method: "GET",
		url: new URL("https://example.amazonaws.com/"),
		headers: {},
		region: "us-east-1",
		service: "service",
		accessKeyId: "AKIDEXAMPLE",
		secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY",
		now: new Date("2015-08-30T12:36:00Z"),
	});
	expect(headers.authorization).toBe(
		"AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31",
	);
});

test("sigv4 auth signs real requests and requires keys", async () => {
	const result = await runSource(
		spec({ path: "/signed", recordPath: "rows" }, ["aws-sigv4"]),
		cfg({ authType: "aws-sigv4", accessKeyId: "AKID", secretAccessKey: "sek", region: "eu-west-1", awsService: "es" }),
	);
	expect(String(result.rows[0].auth)).toContain("Credential=AKID/");
	expect(String(result.rows[0].auth)).toContain("/eu-west-1/es/aws4_request");
	await expect(
		runSource(spec({ path: "/signed" }, ["aws-sigv4"]), cfg({ authType: "aws-sigv4" })),
	).rejects.toThrow("accessKeyId");
});

test("jwt bearer exchanges a signed assertion from a service account json", async () => {
	const account = JSON.stringify({ client_email: "svc@x.iam", private_key: privateKey, token_uri: `${base}/token` });
	const result = await runSource(
		spec({ path: "/secured", recordPath: "rows" }, ["jwt-bearer"]),
		cfg({ authType: "jwt-bearer", serviceAccountJson: account, scope: "sheets" }),
		{ state: memoryState() },
	);
	expect(result.rows).toEqual([{ id: 1 }]);
	await runSource(
		spec({ path: "/secured", recordPath: "rows" }, ["jwt-bearer"]),
		cfg({ authType: "jwt-bearer", clientEmail: "svc@x.iam", privateKey: privateKey.replace(/\n/g, "\\n"), scope: "sheets" }),
	);
	expect(seen.filter((s) => s.path === "/token").length).toBe(1);
	await expect(
		runSource(spec({ path: "/secured" }, ["jwt-bearer"]), cfg({ authType: "jwt-bearer", scope: "sheets" })),
	).rejects.toThrow("private key");
	await expect(
		runSource(
			spec({ path: "/secured" }, ["jwt-bearer"]),
			cfg({ authType: "jwt-bearer", clientEmail: "other@x", privateKey, scope: "sheets" }),
		),
	).rejects.toThrow("invalid_grant");
});

test("mtls presents a client certificate and fails without one", async () => {
	const dir = mkdtempSync(join(tmpdir(), "saas-mtls-"));
	try {
		const run = (args: string[]) => {
			const r = Bun.spawnSync(["openssl", ...args], { cwd: dir, stderr: "pipe" });
			if (r.exitCode !== 0) throw new Error(r.stderr.toString());
		};
		run(["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", "ca.key", "-out", "ca.crt", "-subj", "/CN=test-ca", "-days", "2"]);
		for (const [name, cn] of [["server", "localhost"], ["client", "client"]]) {
			run(["req", "-newkey", "rsa:2048", "-nodes", "-keyout", `${name}.key`, "-out", `${name}.csr`, "-subj", `/CN=${cn}`]);
			await Bun.write(join(dir, `${name}.ext`), "subjectAltName=IP:127.0.0.1,DNS:localhost\n");
			run(["x509", "-req", "-in", `${name}.csr`, "-CA", "ca.crt", "-CAkey", "ca.key", "-CAcreateserial", "-out", `${name}.crt`, "-days", "2", "-extfile", `${name}.ext`]);
		}
		const read = (f: string) => readFileSync(join(dir, f), "utf8");
		const secure = Bun.serve({
			port: 0,
			hostname: "127.0.0.1",
			tls: { cert: read("server.crt"), key: read("server.key"), ca: read("ca.crt"), requestCert: true, rejectUnauthorized: true },
			fetch: () => Response.json({ rows: [{ ok: true }] }),
		});
		try {
			const url = `https://127.0.0.1:${secure.port}`;
			const good = await runSource(
				spec({ path: "/x", recordPath: "rows" }),
				{ baseUrl: url, maxRetries: 0, clientCert: read("client.crt"), clientKey: read("client.key"), caCert: read("ca.crt") },
			);
			expect(good.rows).toEqual([{ ok: true }]);
			await expect(
				runSource(spec({ path: "/x" }), { baseUrl: url, maxRetries: 0, caCert: read("ca.crt") }),
			).rejects.toThrow();
			await expect(
				runSource(spec({ path: "/x" }), { baseUrl: url, clientCert: read("client.crt") }),
			).rejects.toThrow("together");
		} finally {
			secure.stop(true);
		}
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
