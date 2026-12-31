import { createHmac, createPublicKey, createVerify } from "node:crypto";

export type Obj = { body: Uint8Array | string; modified: string };
export type ObjectStore = {
	url: string;
	objects: Map<string, Obj>;
	log: string[];
	stop: () => void;
};

const xml = (s: string) =>
	s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const page = <T>(items: T[], size: number, token: string | null) => {
	const start = token ? Number(token) : 0;
	const slice = items.slice(start, start + size);
	const next = start + size < items.length ? String(start + size) : undefined;
	return { slice, next };
};

const split = (keys: string[], prefix: string, delimiter: string | null) => {
	const files: string[] = [];
	const dirs = new Set<string>();
	for (const key of keys) {
		if (!key.startsWith(prefix)) continue;
		const rest = key.slice(prefix.length);
		const cut = delimiter ? rest.indexOf(delimiter) : -1;
		if (cut >= 0) dirs.add(`${prefix}${rest.slice(0, cut + 1)}`);
		else files.push(key);
	}
	return { files, dirs: [...dirs].sort() };
};

export type StoreOptions = {
	pageSize?: number;
	s3?: { accessKeyId: string; secretAccessKey: string };
	gcsToken?: string;
	azure?: { account: string; container: string; key?: string; sas?: string; bearer?: string };
	jwtPublicKey?: string;
};

export const fakeObjectStore = (
	objects: Map<string, Obj>,
	options: StoreOptions = {},
): ObjectStore => {
	const size = options.pageSize ?? 2;
	const log: string[] = [];
	const bodyOf = (o: Obj) => (typeof o.body === "string" ? new TextEncoder().encode(o.body) : o.body);
	const server = Bun.serve({
		port: 0,
		hostname: "127.0.0.1",
		fetch: async (req) => {
			const url = new URL(req.url);
			log.push(`${req.method} ${url.pathname}${url.search}`);
			const keys = [...objects.keys()].sort();

			if (url.pathname === "/token") {
				const form = new URLSearchParams(await req.text());
				const jwt = form.get("assertion") ?? "";
				const [h, c, sig] = jwt.split(".");
				const ok =
					options.jwtPublicKey &&
					createVerify("RSA-SHA256")
						.update(`${h}.${c}`)
						.verify(createPublicKey(options.jwtPublicKey), Buffer.from(sig, "base64url"));
				if (!ok) return Response.json({ error: "invalid_grant" }, { status: 400 });
				const claims = JSON.parse(Buffer.from(c, "base64url").toString());
				return Response.json({ access_token: `tok-for-${claims.iss}`, expires_in: 3600, scope: claims.scope });
			}

			if (options.s3 && url.pathname.startsWith("/s3bucket")) {
				const auth = req.headers.get("authorization") ?? "";
				const secret = options.s3.secretAccessKey;
				const stamp = req.headers.get("x-amz-date") ?? "";
				const credential = auth.match(/Credential=([^,]+)/)?.[1] ?? "";
				const [akid, day, region, service] = credential.split("/");
				if (akid !== options.s3.accessKeyId || !/Signature=[0-9a-f]{64}/.test(auth))
					return new Response("<Error><Code>AccessDenied</Code></Error>", { status: 403 });
				const signed = auth.match(/SignedHeaders=([^,]+)/)?.[1].split(";") ?? [];
				const headers = signed.map((n) => `${n}:${n === "host" ? url.host : req.headers.get(n)}\n`).join("");
				const query = [...url.searchParams.entries()]
					.map(([k, v]) => [encodeURIComponent(k), encodeURIComponent(v)])
					.sort((a, b) => (a[0] < b[0] ? -1 : 1))
					.map(([k, v]) => `${k}=${v}`)
					.join("&");
				const canonical = [req.method, url.pathname, query, headers, signed.join(";"), req.headers.get("x-amz-content-sha256")].join("\n");
				const hash = new Bun.CryptoHasher("sha256").update(canonical).digest("hex");
				const h = (k: Buffer | string, v: string) => createHmac("sha256", k).update(v).digest();
				const key = h(h(h(h(`AWS4${secret}`, day), region), service), "aws4_request");
				const expected = createHmac("sha256", key)
					.update(`AWS4-HMAC-SHA256\n${stamp}\n${day}/${region}/${service}/aws4_request\n${hash}`)
					.digest("hex");
				if (!auth.endsWith(`Signature=${expected}`))
					return new Response("<Error><Code>SignatureDoesNotMatch</Code></Error>", { status: 403 });
				const rel = decodeURIComponent(url.pathname.slice("/s3bucket".length)).replace(/^\//, "");
				if (url.searchParams.get("list-type") === "2") {
					const { files, dirs } = split(keys, url.searchParams.get("prefix") ?? "", url.searchParams.get("delimiter"));
					const { slice, next } = page(files, size, url.searchParams.get("continuation-token"));
					const contents = slice
						.map((k) => {
							const o = objects.get(k) as Obj;
							return `<Contents><Key>${xml(k)}</Key><Size>${bodyOf(o).length}</Size><LastModified>${o.modified}</LastModified><ETag>"x"</ETag></Contents>`;
						})
						.join("");
					const prefixes = next ? "" : dirs.map((d) => `<CommonPrefixes><Prefix>${xml(d)}</Prefix></CommonPrefixes>`).join("");
					return new Response(
						`<?xml version="1.0"?><ListBucketResult><IsTruncated>${next ? "true" : "false"}</IsTruncated>${next ? `<NextContinuationToken>${next}</NextContinuationToken>` : ""}${contents}${prefixes}</ListBucketResult>`,
					);
				}
				const o = objects.get(rel);
				return o ? new Response(bodyOf(o)) : new Response("<Error><Code>NoSuchKey</Code></Error>", { status: 404 });
			}

			if (url.pathname.startsWith("/storage/v1/b/gbucket/o")) {
				const auth = req.headers.get("authorization");
				if (auth !== `Bearer ${options.gcsToken}`) return new Response("denied", { status: 401 });
				const rest = url.pathname.slice("/storage/v1/b/gbucket/o".length);
				if (rest === "") {
					const { files, dirs } = split(keys, url.searchParams.get("prefix") ?? "", url.searchParams.get("delimiter"));
					const { slice, next } = page(files, size, url.searchParams.get("pageToken"));
					return Response.json({
						items: slice.map((k) => ({ name: k, size: String(bodyOf(objects.get(k) as Obj).length), updated: (objects.get(k) as Obj).modified })),
						prefixes: next ? undefined : dirs,
						nextPageToken: next,
					});
				}
				const o = objects.get(decodeURIComponent(rest.slice(1)));
				return o && url.searchParams.get("alt") === "media" ? new Response(bodyOf(o)) : new Response("missing", { status: 404 });
			}

			if (options.azure && url.pathname.startsWith(`/${options.azure.account}/${options.azure.container}`)) {
				const az = options.azure;
				if (az.sas) {
					if (url.searchParams.get("sig") !== az.sas) return new Response("denied", { status: 403 });
				} else if (az.bearer) {
					if (req.headers.get("authorization") !== `Bearer ${az.bearer}`) return new Response("denied", { status: 403 });
				} else if (az.key) {
					const date = req.headers.get("x-ms-date") ?? "";
					const version = req.headers.get("x-ms-version") ?? "";
					const params = [...url.searchParams.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1));
					const resource = `${url.pathname}${params.map(([k, v]) => `\n${k.toLowerCase()}:${v}`).join("")}`;
					const toSign = `${req.method}\n\n\n\n\n\n\n\n\n\n\n\nx-ms-date:${date}\nx-ms-version:${version}\n${resource}`;
					const expected = `SharedKey ${az.account}:${createHmac("sha256", Buffer.from(az.key, "base64")).update(toSign).digest("base64")}`;
					if (req.headers.get("authorization") !== expected) return new Response("bad signature", { status: 403 });
				}
				const rest = url.pathname.slice(`/${az.account}/${az.container}`.length).replace(/^\//, "");
				if (url.searchParams.get("comp") === "list") {
					const { files, dirs } = split(keys, url.searchParams.get("prefix") ?? "", url.searchParams.get("delimiter"));
					const { slice, next } = page(files, size, url.searchParams.get("marker"));
					const blobs = slice
						.map((k) => {
							const o = objects.get(k) as Obj;
							return `<Blob><Name>${xml(k)}</Name><Properties><Content-Length>${bodyOf(o).length}</Content-Length><Last-Modified>${o.modified}</Last-Modified><Etag>0x1</Etag></Properties></Blob>`;
						})
						.join("");
					const prefixes = next ? "" : dirs.map((d) => `<BlobPrefix><Name>${xml(d)}</Name></BlobPrefix>`).join("");
					return new Response(
						`<?xml version="1.0"?><EnumerationResults><Blobs>${blobs}${prefixes}</Blobs><NextMarker>${next ?? ""}</NextMarker></EnumerationResults>`,
					);
				}
				const o = objects.get(decodeURIComponent(rest));
				return o ? new Response(bodyOf(o)) : new Response("missing", { status: 404 });
			}
			return new Response("not found", { status: 404 });
		},
	});
	return { url: `http://127.0.0.1:${server.port}`, objects, log, stop: () => server.stop(true) };
};
