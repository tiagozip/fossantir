import { createHmac } from "node:crypto";
import { ConfigError, type Entry, flag, text } from "./core";
import { defineFiles } from "./files";
import { googleToken } from "./gcp-auth";
import { httpBytes, httpText, trimSlash } from "./http";
import { signV4 } from "./sigv4";

const unescapeXml = (value: string) =>
	value
		.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(Number.parseInt(h, 16)))
		.replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&quot;/g, '"')
		.replace(/&apos;/g, "'")
		.replace(/&amp;/g, "&");

const tag = (block: string, name: string) => {
	const match = block.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`));
	return match ? unescapeXml(match[1]) : undefined;
};

const blocks = (xml: string, name: string) =>
	[...xml.matchAll(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, "g"))].map((m) => m[1]);

type Page = {
	files: Entry[];
	dirs: string[];
	next?: string;
};

const listAll = async (
	page: (token: string | undefined) => Promise<Page>,
): Promise<{ files: Entry[]; dirs: string[] }> => {
	const files: Entry[] = [];
	const dirs: string[] = [];
	let token: string | undefined;
	for (let i = 0; i < 1000; i++) {
		const result = await page(token);
		files.push(...result.files);
		dirs.push(...result.dirs);
		if (!result.next) return { files, dirs };
		token = result.next;
	}
	throw new ConfigError("listing has more than 1000 pages");
};

const prefixFor = (dir: string, recursive: boolean) => {
	if (dir === "") return "";
	return recursive ? dir : `${dir.replace(/\/+$/, "")}/`;
};

const objectLs = async (
	dir: string,
	recursive: boolean,
	page: (prefix: string, delimiter: string | undefined, token: string | undefined) => Promise<Page>,
): Promise<Entry[]> => {
	const prefix = prefixFor(dir, recursive);
	const result = await listAll((token) => page(prefix, recursive ? undefined : "/", token));
	const files = result.files.filter((f) => !f.path.endsWith("/"));
	if (recursive)
		return files.filter(
			(f) => dir === "" || f.path === dir || f.path.startsWith(`${dir.replace(/\/+$/, "")}/`),
		);
	return [
		...result.dirs.map(
			(d): Entry => {
				const clean = d.replace(/\/$/, "");
				return { name: clean.slice(clean.lastIndexOf("/") + 1), path: clean, kind: "directory" };
			},
		),
		...files,
	];
};

const nameOf = (key: string) => key.slice(key.lastIndexOf("/") + 1);

const s3Base = (config: Record<string, unknown>) => {
	const bucket = text(config, "bucket");
	const endpoint = trimSlash(text(config, "endpoint"));
	const region = text(config, "region") || "us-east-1";
	if (!endpoint) {
		if (flag(config, "pathStyle"))
			return { base: `https://s3.${region}.amazonaws.com/${bucket}`, region };
		return { base: `https://${bucket}.s3.${region}.amazonaws.com`, region };
	}
	if (flag(config, "virtualHost")) {
		const url = new URL(endpoint);
		return { base: `${url.protocol}//${bucket}.${url.host}${url.pathname.replace(/\/$/, "")}`, region };
	}
	return { base: `${endpoint}/${bucket}`, region };
};

const s3Request = (config: Record<string, unknown>, url: URL) => {
	const accessKeyId = text(config, "accessKeyId");
	const secretAccessKey = typeof config.secretAccessKey === "string" ? config.secretAccessKey : "";
	if (!accessKeyId || !secretAccessKey) return {};
	return signV4({
		method: "GET",
		url,
		region: text(config, "region") || "us-east-1",
		service: "s3",
		accessKeyId,
		secretAccessKey,
		sessionToken: text(config, "sessionToken") || undefined,
	});
};

const encodeKey = (key: string) =>
	key
		.split("/")
		.map((s) => encodeURIComponent(s))
		.join("/");

export const s3Kind = defineFiles({
	id: "s3-files",
	name: "Amazon S3",
	description:
		"read csv, json, parquet, avro and excel objects from an s3 or s3-compatible bucket, optionally only new or changed objects",
	category: "object-store",
	fields: [
		{ key: "bucket", label: "Bucket", required: true },
		{ key: "region", label: "Region", required: false, default: "us-east-1" },
		{
			key: "endpoint",
			label: "Endpoint url",
			required: false,
			help: "For minio, r2 and other s3-compatible stores. Leave empty for aws.",
		},
		{ key: "accessKeyId", label: "Access key id", required: false, secret: true },
		{ key: "secretAccessKey", label: "Secret access key", required: false, secret: true },
		{ key: "sessionToken", label: "Session token", required: false, secret: true },
		{ key: "pathStyle", label: "Path style addressing", required: false, type: "boolean" },
	],
	ls: (config, dir, recursive) =>
		objectLs(dir, recursive, async (prefix, delimiter, token) => {
			const { base } = s3Base(config);
			const url = new URL(`${base}/`);
			url.searchParams.set("list-type", "2");
			if (prefix) url.searchParams.set("prefix", prefix);
			if (delimiter) url.searchParams.set("delimiter", delimiter);
			if (token) url.searchParams.set("continuation-token", token);
			const xml = await httpText(url.toString(), { headers: s3Request(config, url) });
			return {
				files: blocks(xml, "Contents").map(
					(b): Entry => {
						const key = tag(b, "Key") ?? "";
						return {
							name: nameOf(key),
							path: key,
							kind: "file",
							size: Number(tag(b, "Size") ?? 0),
							modifiedAt: tag(b, "LastModified"),
						};
					},
				),
				dirs: blocks(xml, "CommonPrefixes").map((b) => tag(b, "Prefix") ?? ""),
				next:
					tag(xml, "IsTruncated") === "true"
						? tag(xml, "NextContinuationToken")
						: undefined,
			};
		}),
	fetch: (config, path) => {
		const { base } = s3Base(config);
		const url = new URL(`${base}/${encodeKey(path)}`);
		return httpBytes(url.toString(), { headers: s3Request(config, url), timeoutMs: 120000 });
	},
});

const gcsBase = (config: Record<string, unknown>) =>
	trimSlash(text(config, "endpoint") || "https://storage.googleapis.com");

const gcsAuth = async (config: Record<string, unknown>) => ({
	authorization: `Bearer ${await googleToken(config, "https://www.googleapis.com/auth/devstorage.read_only")}`,
});

export const gcsKind = defineFiles({
	id: "gcs-files",
	name: "Google Cloud Storage",
	description:
		"read csv, json, parquet, avro and excel objects from a google cloud storage bucket, optionally only new or changed objects",
	category: "object-store",
	fields: [
		{ key: "bucket", label: "Bucket", required: true },
		{ key: "endpoint", label: "Endpoint url", required: false },
		{ key: "accessToken", label: "OAuth access token", required: false, secret: true },
		{
			key: "serviceAccountKey",
			label: "Service account key json",
			required: false,
			secret: true,
		},
	],
	ls: (config, dir, recursive) =>
		objectLs(dir, recursive, async (prefix, delimiter, token) => {
			const url = new URL(`${gcsBase(config)}/storage/v1/b/${encodeURIComponent(text(config, "bucket"))}/o`);
			if (prefix) url.searchParams.set("prefix", prefix);
			if (delimiter) url.searchParams.set("delimiter", delimiter);
			if (token) url.searchParams.set("pageToken", token);
			const body = JSON.parse(
				await httpText(url.toString(), { headers: await gcsAuth(config) }),
			) as {
				items?: Array<{ name: string; size?: string; updated?: string; etag?: string }>;
				prefixes?: string[];
				nextPageToken?: string;
			};
			return {
				files: (body.items ?? []).map(
					(i): Entry => ({
						name: nameOf(i.name),
						path: i.name,
						kind: "file",
						size: Number(i.size ?? 0),
						modifiedAt: i.updated ?? i.etag,
					}),
				),
				dirs: body.prefixes ?? [],
				next: body.nextPageToken,
			};
		}),
	fetch: async (config, path) =>
		httpBytes(
			`${gcsBase(config)}/storage/v1/b/${encodeURIComponent(text(config, "bucket"))}/o/${encodeURIComponent(path)}?alt=media`,
			{ headers: await gcsAuth(config), timeoutMs: 120000 },
		),
});

const azureBase = (config: Record<string, unknown>) =>
	trimSlash(
		text(config, "endpoint") ||
			`https://${text(config, "account")}.blob.core.windows.net`,
	);

export const azureSharedKey = (input: {
	method: string;
	url: URL;
	account: string;
	key: string;
	date: string;
	version: string;
}) => {
	const canonicalHeaders = `x-ms-date:${input.date}\nx-ms-version:${input.version}\n`;
	const params = new Map<string, string[]>();
	for (const [k, v] of input.url.searchParams.entries()) {
		const name = k.toLowerCase();
		params.set(name, [...(params.get(name) ?? []), v]);
	}
	const canonicalQuery = [...params.keys()]
		.sort()
		.map((k) => `\n${k}:${(params.get(k) as string[]).sort().join(",")}`)
		.join("");
	const resourcePath = input.url.pathname.startsWith(`/${input.account}/`)
		? input.url.pathname
		: `/${input.account}${input.url.pathname}`;
	const canonicalResource = `${resourcePath}${canonicalQuery}`;
	const toSign = [
		input.method.toUpperCase(),
		"",
		"",
		"",
		"",
		"",
		"",
		"",
		"",
		"",
		"",
		"",
		`${canonicalHeaders}${canonicalResource}`,
	].join("\n");
	const signature = createHmac("sha256", Buffer.from(input.key, "base64"))
		.update(toSign, "utf8")
		.digest("base64");
	return `SharedKey ${input.account}:${signature}`;
};

const azureHeaders = (config: Record<string, unknown>, url: URL) => {
	const token = text(config, "accessToken");
	if (token) return { authorization: `Bearer ${token}`, "x-ms-version": "2023-11-03" };
	const key = typeof config.accountKey === "string" ? config.accountKey : "";
	if (!key) return {};
	const date = new Date().toUTCString();
	const version = "2023-11-03";
	return {
		"x-ms-date": date,
		"x-ms-version": version,
		authorization: azureSharedKey({
			method: "GET",
			url,
			account: text(config, "account"),
			key,
			date,
			version,
		}),
	};
};

const withSas = (config: Record<string, unknown>, url: URL) => {
	const sas = typeof config.sasToken === "string" ? config.sasToken.replace(/^\?/, "") : "";
	if (!sas) return;
	for (const [k, v] of new URLSearchParams(sas).entries()) url.searchParams.set(k, v);
};

export const azureKind = defineFiles({
	id: "azure-blob-files",
	name: "Azure Blob Storage",
	description:
		"read csv, json, parquet, avro and excel blobs from an azure storage container, optionally only new or changed blobs",
	category: "object-store",
	fields: [
		{ key: "account", label: "Storage account", required: true },
		{ key: "container", label: "Container", required: true },
		{ key: "endpoint", label: "Endpoint url", required: false },
		{ key: "accountKey", label: "Account key", required: false, secret: true },
		{ key: "sasToken", label: "SAS token", required: false, secret: true },
		{ key: "accessToken", label: "Entra access token", required: false, secret: true },
	],
	ls: (config, dir, recursive) =>
		objectLs(dir, recursive, async (prefix, delimiter, marker) => {
			const url = new URL(`${azureBase(config)}/${encodeURIComponent(text(config, "container"))}`);
			url.searchParams.set("restype", "container");
			url.searchParams.set("comp", "list");
			if (prefix) url.searchParams.set("prefix", prefix);
			if (delimiter) url.searchParams.set("delimiter", delimiter);
			if (marker) url.searchParams.set("marker", marker);
			withSas(config, url);
			const xml = await httpText(url.toString(), { headers: azureHeaders(config, url) });
			return {
				files: blocks(xml, "Blob").map(
					(b): Entry => {
						const name = tag(b, "Name") ?? "";
						return {
							name: nameOf(name),
							path: name,
							kind: "file",
							size: Number(tag(b, "Content-Length") ?? 0),
							modifiedAt: tag(b, "Last-Modified") ?? tag(b, "Etag"),
						};
					},
				),
				dirs: blocks(xml, "BlobPrefix").map((b) => tag(b, "Name") ?? ""),
				next: tag(xml, "NextMarker") || undefined,
			};
		}),
	fetch: (config, path) => {
		const url = new URL(
			`${azureBase(config)}/${encodeURIComponent(text(config, "container"))}/${encodeKey(path)}`,
		);
		withSas(config, url);
		return httpBytes(url.toString(), { headers: azureHeaders(config, url), timeoutMs: 120000 });
	},
});
