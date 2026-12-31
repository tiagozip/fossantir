import { expect, test } from "bun:test";
import gateway from "./graphql-gateway";

const run = async (name: string, hash: string, variables: Record<string, unknown>) => {
	const url = new URL("http://localhost/graphql-gateway/api/bulk");
	const response = await gateway.handle({
		req: new Request(url, { method: "POST" }),
		url,
		path: url.pathname,
		method: "POST",
		body: async () => ({ requests: [{ name, hash, variables }] }),
	});
	const event = (await response?.text())?.trim().replace(/^data:/, "");
	return JSON.parse(event ?? "{}").data;
};

const generateHash =
	"5d5ed282fef683bf62962bcf0b8762b7161d81b646b03793866d68d8d234932d";
const listHash =
	"65123f7faa6381255d602b36711c52ad91445c540c6d7bcb7cbafb22acf6e134";
const generatorHash =
	"a99215dbdeab4623fb574be5139d277ee4efb4f5ae6992770e20302e7439a121";
const repositoryRid = "ri.artifacts.main.repository.osdk-test-app";
const dataScope = {
	ontology: {
		ontologyRid: "ri.ontology.main.ontology.demo",
		objectTypes: ["ri.ontology.main.object-type.flight"],
		actionTypes: [],
		linkTypes: [],
	},
};

test("generate sdk version stores the version and lists it with its data scope", async () => {
	const variables = {
		repositoryRid,
		packageName: "@osdk-test/sdk",
		version: "0.1.0",
		npm: { generatorVersion: "2.6.0" },
		conda: null,
		dataScope,
	};
	const created = await run("GenerateSdkVersion", generateHash, variables);
	const result = created.createThirdPartyApplicationStandaloneSdkV3;
	expect(result.__typename).toBe(
		"CreateThirdPartyApplicationStandaloneResult_Success",
	);
	expect(result.sdkVersion.version).toBe("0.1.0");

	const again = await run("GenerateSdkVersion", generateHash, variables);
	expect(again.createThirdPartyApplicationStandaloneSdkV3.__typename).toBe(
		"CreateThirdPartyApplicationStandaloneResult_SdkAlreadyExists",
	);

	const bad = await run("GenerateSdkVersion", generateHash, {
		...variables,
		packageName: "Bad Name",
	});
	expect(bad.createThirdPartyApplicationStandaloneSdkV3.__typename).toBe(
		"CreateThirdPartyApplicationStandaloneResult_InvalidApplicationPackageName",
	);

	const listed = await run(
		"GetRepositorySdkVersionsWithMetadataAndDataScopeQuery",
		listHash,
		{ repositoryRid, pageSize: 10 },
	);
	const pkg =
		listed.artifactsRepository.thirdPartyApplicationStandaloneSdkPackages
			.values[0];
	expect(pkg.packageName).toBe("@osdk-test/sdk");
	const version = pkg.thirdPartyApplicationStandaloneSdkVersions.values[0];
	expect(version.npmSdk.status.succeededAt).toBeDefined();
	expect(version.npmSdk.generatorVersionV2.version).toBe("2.6.0");
	expect(version.dataScope.objectTypesV2[0].objectTypeRid).toBe(
		"ri.ontology.main.object-type.flight",
	);

	const single = await run("GetSdkVersionDataScopeAndMetadataQuery", listHash, {
		repositoryRid,
		packageName: "@osdk-test/sdk",
		version: "0.1.0",
	});
	expect(
		single.artifactsRepository.thirdPartyApplicationStandaloneSdkPackage
			.thirdPartyApplicationStandaloneSdkVersion.version,
	).toBe("0.1.0");

	const publish = await run("PublishSdkQuery", generateHash, {
		repositoryRid,
		packageName: "@osdk-test/sdk",
	});
	expect(
		publish.artifactsRepository.thirdPartyApplicationStandaloneSdkPackage
			.thirdPartyApplicationStandaloneSdkVersions.values[0].version,
	).toBe("0.1.0");
	expect(publish.typescriptSdkGeneratorVersions.values[0].version).toBe("2.6.0");
});

test("generator version range query lists npm and python generators", async () => {
	const data = await run("GetSdkGeneratorVersionsForRangeQuery", generatorHash, {
		pythonSemverRange: "^2.0.0",
		typescriptSemverRange: "^2.0.0",
		includeRecalled: false,
		includeReleaseCandidates: false,
		pageSize: 5,
	});
	expect(data.typescriptSdkGeneratorVersions.values[0].version).toBe("2.6.0");
	expect(data.pythonSdkGeneratorVersions.values[0].version).toBe("2.1.0");
});
