import { expect, test } from "bun:test";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import artifacts from "../services/artifacts";
import metadata from "../services/ontology-v2-metadata";
import osdk, { generatorCommand } from "../services/osdk-sdk";

process.env.FOSSANTIR_OSDK_GENERATOR = `bun ${join(import.meta.dir, "fixtures", "fake-osdk-generator.ts")}`;

const owner = await createUser({ username: `osdk-sdk-${crypto.randomUUID()}` });
const user: CurrentUser = {
	id: owner.id,
	username: owner.username,
	displayName: owner.displayName,
	email: owner.email,
	isAdmin: true,
	roles: [],
	directRoles: [],
	inheritedRoles: [],
};

const call = (service: typeof osdk, method: string, path: string, value?: unknown) =>
	userContext.run(user, async () => {
		const url = new URL(`http://localhost${path}`);
		const response = await service.handle({
			req: new Request(url, { method }),
			url,
			path: url.pathname,
			method,
			body: async () => value,
		});
		if (!response) throw new Error(`unhandled ${method} ${path}`);
		return response;
	});

const repository = async () => {
	const response = await call(artifacts, "PUT", "/artifacts/api/repositories", {
		name: `osdk sdk test ${crypto.randomUUID()}`,
		parentCompassRid: "ri.compass.main.folder.proj-demo",
	});
	return ((await response.json()) as { artifactsRepositoryRid: string })
		.artifactsRepositoryRid;
};

const generate = (body: unknown) =>
	call(osdk, "POST", "/fossantir/api/osdk/sdks/generate", body);

test("generates an sdk version and serves it from the npm registry", async () => {
	const repositoryRid = await repository();
	const response = await generate({
		repositoryRid,
		packageName: "@acme/flights-sdk",
		version: "1.2.3",
		objectTypes: ["flights"],
		actionTypes: ["create-flights"],
	});
	expect(response.status).toBe(200);
	const result = (await response.json()) as { registry: string; install: string };
	expect(result.registry).toBe(
		`http://localhost/artifacts/api/repositories/${repositoryRid}/contents/release/npm/`,
	);
	const packument = (await (
		await call(
			artifacts,
			"GET",
			`/artifacts/api/repositories/${repositoryRid}/contents/release/npm/@acme%2fflights-sdk`,
		)
	).json()) as {
		versions: Record<string, { dist: { tarball: string; integrity: string } }>;
		"dist-tags": { latest: string };
	};
	expect(packument["dist-tags"].latest).toBe("1.2.3");
	const { tarball, integrity } = packument.versions["1.2.3"].dist;
	expect(integrity).toStartWith("sha512-");
	const download = await call(artifacts, "GET", new URL(tarball).pathname);
	expect(download.status).toBe(200);
	const unpacked = new TextDecoder().decode(
		gunzipSync(new Uint8Array(await download.arrayBuffer())),
	);
	expect(unpacked).toContain("package/package.json");
	expect(unpacked).toContain("--objectTypes");
	expect(unpacked).toContain("create-flights");

	const listed = await call(
		osdk,
		"GET",
		`/fossantir/api/osdk/sdks/${repositoryRid}?packageName=@acme/flights-sdk`,
	);
	expect(((await listed.json()) as { versions: string[] }).versions).toEqual(["1.2.3"]);

	const again = await generate({
		repositoryRid,
		packageName: "@acme/flights-sdk",
		version: "1.2.3",
		objectTypes: ["flights"],
	});
	expect(again.status).toBe(409);
});

test("rejects bad input before running the generator", async () => {
	const repositoryRid = await repository();
	const base = { repositoryRid, packageName: "sdk", version: "1.0.0", objectTypes: ["flights"] };
	expect((await generate({ ...base, packageName: "Bad Name" })).status).toBe(400);
	expect((await generate({ ...base, version: "one" })).status).toBe(400);
	expect((await generate({ ...base, objectTypes: ["$(rm)"] })).status).toBe(400);
	expect((await generate({ ...base, objectTypes: [] })).status).toBe(400);
	expect(
		(await generate({ ...base, repositoryRid: "ri.artifacts.main.repository.missing" }))
			.status,
	).toBe(404);
});

test("a failing generator returns its log", async () => {
	const repositoryRid = await repository();
	const response = await generate({
		repositoryRid,
		packageName: "broken-sdk",
		version: "1.0.0",
		objectTypes: ["fail"],
	});
	expect(response.status).toBe(500);
	const body = (await response.json()) as { errorName: string; parameters: { log: string } };
	expect(body.errorName).toBe("Osdk:SdkGenerationFailed");
	expect(body.parameters.log).toContain("refused");
});

test("ontology full metadata and load metadata answer the generator's calls", async () => {
	const full = await call(metadata, "GET", "/api/v2/ontologies/fossantir/fullMetadata");
	const body = (await full.json()) as {
		ontology: { apiName: string };
		objectTypes: Record<string, { objectType: { apiName: string } }>;
		actionTypesFullMetadata: Record<string, { actionType: unknown }>;
		queryTypes: Record<string, unknown>;
	};
	expect(body.ontology.apiName).toBe("fossantir");
	expect(body.objectTypes.flights.objectType.apiName).toBe("flights");
	expect(body.actionTypesFullMetadata["create-flights"].actionType).toBeObject();
	expect(Object.keys(body.queryTypes)).toContain("sumOrderAmounts:1.1.0");

	const loaded = await call(metadata, "POST", "/api/v2/ontologies/fossantir/metadata", {
		objectTypes: ["flights"],
		linkTypes: [],
		actionTypes: ["modify-flights"],
		queryTypes: ["sumOrderAmounts"],
		interfaceTypes: [],
	});
	const picked = (await loaded.json()) as {
		objectTypes: Record<string, { linkTypes: unknown[] }>;
		actionTypes: Record<string, { parameters: Record<string, { required: boolean }> }>;
		queryTypes: Record<string, unknown>;
	};
	expect(Object.keys(picked.objectTypes)).toEqual(["flights"]);
	expect(picked.objectTypes.flights.linkTypes).toEqual([]);
	expect(picked.actionTypes["modify-flights"].parameters.flight_id.required).toBe(false);
	expect(picked.actionTypes["modify-flights"].parameters.objectRid.required).toBe(true);
	expect(Object.keys(picked.queryTypes)).toEqual(["sumOrderAmounts"]);

	const missing = await call(metadata, "GET", "/api/v2/ontologies/nope/fullMetadata");
	expect(missing.status).toBe(404);
});

test("uses the pinned local generator when no override is set", async () => {
	const override = process.env.FOSSANTIR_OSDK_GENERATOR;
	delete process.env.FOSSANTIR_OSDK_GENERATOR;
	const command = generatorCommand();
	process.env.FOSSANTIR_OSDK_GENERATOR = override;
	expect(command[0]).toBe("bun");
	expect(command[1]).toEndWith("node_modules/.bin/foundry-sdk-generator");
	const pkg = await Bun.file(
		join(import.meta.dir, "../../node_modules/@osdk/foundry-sdk-generator/package.json"),
	).json();
	expect(pkg.version).toBe("2.94.0");
});
