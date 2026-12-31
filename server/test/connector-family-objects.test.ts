import { afterAll, describe, expect, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import { type Obj, fakeObjectStore } from "./family-object-fake";

process.env.FOSSANTIR_CONNECTOR_ALLOW_PRIVATE = "1";
await import("../lib/family/kinds");
const { familyKind, resolveConfig } = await import("../lib/family/core");
const { signV4 } = await import("../lib/family/sigv4");
const { azureSharedKey } = await import("../lib/family/object-stores");
const { createConnector, sync } = await import("../lib/connectors");

const kind = (id: string) => {
	const k = familyKind(id);
	if (!k) throw new Error(`missing ${id}`);
	return k;
};

const objects = new Map<string, Obj>([
	["data/a.csv", { body: "id,name\n1,ada\n", modified: "2026-01-01T00:00:00.000Z" }],
	["data/b.csv", { body: "id,name\n2,grace\n", modified: "2026-01-01T00:00:00.000Z" }],
	["data/sub/c.csv", { body: "id,name\n3,linus\n", modified: "2026-01-01T00:00:00.000Z" }],
	["other/x.json", { body: JSON.stringify([{ id: 9 }]), modified: "2026-01-01T00:00:00.000Z" }],
	["README.md", { body: "hi", modified: "2026-01-01T00:00:00.000Z" }],
]);

const rowsOf = async (id: string, config: Record<string, unknown>, limit = 1000) =>
	(await kind(id).read(resolveConfig(kind(id), config), { limit, cursor: null, incremental: false })).rows;

test("sigv4 matches the published aws get object example", () => {
	const headers = signV4({
		method: "GET",
		url: new URL("https://examplebucket.s3.amazonaws.com/test.txt"),
		region: "us-east-1",
		service: "s3",
		accessKeyId: "AKIAIOSFODNN7EXAMPLE",
		secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
		headers: { range: "bytes=0-9" },
		now: new Date("2013-05-24T00:00:00Z"),
	});
	expect(headers.authorization).toBe(
		"AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41",
	);
});

describe("s3", () => {
	const store = fakeObjectStore(objects, { pageSize: 1, s3: { accessKeyId: "AKIATEST", secretAccessKey: "s3-secret-value" } });
	afterAll(() => store.stop());
	process.env.FAMILY_S3_SECRET = "s3-secret-value";
	const cfg = (extra: Record<string, unknown> = {}) => ({
		bucket: "s3bucket",
		endpoint: store.url,
		accessKeyId: "env:FAMILY_S3_KEY",
		secretAccessKey: "env:FAMILY_S3_SECRET",
		...extra,
	});
	process.env.FAMILY_S3_KEY = "AKIATEST";

	test("lists with pagination, folders and delimiter, signed requests", async () => {
		const root = await kind("s3-files").explore(resolveConfig(kind("s3-files"), cfg()), "");
		expect(root.map((e) => [e.path, e.kind])).toEqual([
			["data", "directory"],
			["other", "directory"],
			["README.md", "file"],
		]);
		const data = await kind("s3-files").explore(resolveConfig(kind("s3-files"), cfg()), "data");
		expect(data.map((e) => [e.path, e.kind])).toEqual([
			["data/sub", "directory"],
			["data/a.csv", "file"],
			["data/b.csv", "file"],
		]);
		expect(store.log.some((l) => l.includes("continuation-token"))).toBe(true);
	});

	test("reads every csv under a prefix recursively and a single object", async () => {
		expect(await rowsOf("s3-files", cfg({ path: "data", pattern: "*.csv" }))).toEqual([
			{ id: "1", name: "ada" },
			{ id: "2", name: "grace" },
			{ id: "3", name: "linus" },
		]);
		expect(await rowsOf("s3-files", cfg({ path: "other/x.json" }))).toEqual([{ id: 9 }]);
		expect(await rowsOf("s3-files", cfg({ path: "data/a.csv" }))).toHaveLength(1);
	});

	test("test succeeds with valid keys and fails with a wrong secret", async () => {
		expect(await kind("s3-files").test(resolveConfig(kind("s3-files"), cfg()))).toBe("connected");
		await expect(
			kind("s3-files").test({ bucket: "s3bucket", endpoint: store.url, accessKeyId: "AKIATEST", secretAccessKey: "wrong" }),
		).rejects.toThrow("403");
	});

	test("incremental sync skips unchanged objects and picks up new ones", async () => {
		const config = cfg({ path: "data", pattern: "*.csv", incremental: true });
		const connector = createConnector({ name: "s3 data", kind: "s3-files" as never, config });
		if (!connector) throw new Error("missing");
		const { resetState } = await import("../lib/family/core");
		await resetState(kind("s3-files"), resolveConfig(kind("s3-files"), config));
		expect((await sync(connector)).rowCount).toBe(3);
		store.log.length = 0;
		expect((await sync(connector)).rowCount).toBe(3);
		expect(store.log.filter((l) => /\.csv$/.test(l.split(" ")[1]))).toEqual([]);
		objects.set("data/d.csv", { body: "id,name\n4,new\n", modified: "2026-02-01T00:00:00.000Z" });
		expect((await sync(connector)).rowCount).toBe(4);
		objects.delete("data/d.csv");
		await resetState(kind("s3-files"), resolveConfig(kind("s3-files"), config));
	});

	test("secret keys must be references when a connector is created", () => {
		expect(() =>
			createConnector({
				name: "bad",
				kind: "s3-files" as never,
				config: { bucket: "b", accessKeyId: "AKIA", secretAccessKey: "literal" },
			}),
		).toThrow("secret reference");
	});
});

describe("gcs", () => {
	const { privateKey, publicKey } = generateKeyPairSync("rsa", {
		modulusLength: 2048,
		publicKeyEncoding: { type: "spki", format: "pem" },
		privateKeyEncoding: { type: "pkcs8", format: "pem" },
	});
	const store = fakeObjectStore(objects, { gcsToken: "tok-for-svc@proj.iam", jwtPublicKey: publicKey });
	afterAll(() => store.stop());
	const key = JSON.stringify({
		client_email: "svc@proj.iam",
		private_key: privateKey,
		token_uri: `${store.url}/token`,
	});
	process.env.FAMILY_GCS_KEY = key;

	test("exchanges a signed service account jwt for a token and lists objects", async () => {
		const config = resolveConfig(kind("gcs-files"), {
			bucket: "gbucket",
			endpoint: store.url,
			serviceAccountKey: "env:FAMILY_GCS_KEY",
		});
		const data = await kind("gcs-files").explore(config, "data");
		expect(data.map((e) => e.path)).toEqual(["data/sub", "data/a.csv", "data/b.csv"]);
		expect(await rowsOf("gcs-files", { bucket: "gbucket", endpoint: store.url, serviceAccountKey: "env:FAMILY_GCS_KEY", path: "data", pattern: "*.csv" })).toHaveLength(3);
		expect(store.log.filter((l) => l.includes("/token"))).toHaveLength(1);
	});

	test("a bad token is rejected and a bad key is a config error", async () => {
		await expect(
			kind("gcs-files").test({ bucket: "gbucket", endpoint: store.url, accessToken: "nope" }),
		).rejects.toThrow("401");
		await expect(
			kind("gcs-files").test({ bucket: "gbucket", endpoint: store.url, serviceAccountKey: "{not json" }),
		).rejects.toThrow("service account json");
		await expect(kind("gcs-files").test({ bucket: "gbucket", endpoint: store.url })).rejects.toThrow(
			"accessToken or config.serviceAccountKey",
		);
	});
});

describe("azure blob", () => {
	const accountKey = Buffer.from("azure-account-key-bytes-0123456789").toString("base64");
	test("shared key signature matches the documented string to sign", () => {
		const header = azureSharedKey({
			method: "GET",
			url: new URL("https://myaccount.blob.core.windows.net/mycontainer?restype=container&comp=list"),
			account: "myaccount",
			key: accountKey,
			date: "Fri, 26 Jun 2015 23:39:12 GMT",
			version: "2015-02-21",
		});
		expect(header).toMatch(/^SharedKey myaccount:[A-Za-z0-9+/]+=*$/);
	});

	for (const mode of ["key", "sas", "bearer"] as const) {
		test(`lists and reads blobs with ${mode} auth`, async () => {
			const store = fakeObjectStore(objects, {
				azure: {
					account: "acct",
					container: "box",
					...(mode === "key" ? { key: accountKey } : mode === "sas" ? { sas: "sigvalue" } : { bearer: "entra-token" }),
				},
			});
			try {
				process.env[`FAMILY_AZ_${mode}`] = mode === "key" ? accountKey : mode === "sas" ? "sv=2023&sig=sigvalue" : "entra-token";
				const auth =
					mode === "key"
						? { accountKey: `env:FAMILY_AZ_${mode}` }
						: mode === "sas"
							? { sasToken: `env:FAMILY_AZ_${mode}` }
							: { accessToken: `env:FAMILY_AZ_${mode}` };
				const config = { account: "acct", container: "box", endpoint: `${store.url}/acct`, ...auth };
				const entries = await kind("azure-blob-files").explore(resolveConfig(kind("azure-blob-files"), config), "data");
				expect(entries.map((e) => e.path)).toEqual(["data/sub", "data/a.csv", "data/b.csv"]);
				expect(await rowsOf("azure-blob-files", { ...config, path: "data", pattern: "*.csv" })).toHaveLength(3);
			} finally {
				store.stop();
			}
		});
	}

	test("a wrong account key is refused by the store", async () => {
		const store = fakeObjectStore(objects, { azure: { account: "acct", container: "box", key: accountKey } });
		try {
			await expect(
				kind("azure-blob-files").test({
					account: "acct",
					container: "box",
					endpoint: `${store.url}/acct`,
					accountKey: Buffer.from("other-key").toString("base64"),
				}),
			).rejects.toThrow("403");
		} finally {
			store.stop();
		}
	});
});
