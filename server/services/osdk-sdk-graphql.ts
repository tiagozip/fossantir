import { explicitNull } from "../lib/gql-synth";

type Args = Record<string, unknown>;

type SdkVersionRecord = {
	version: string;
	dataScope: Args;
	npm?: string;
	conda?: string;
	createdAt: string;
};

type SdkPackageRecord = {
	rid: string;
	packageName: string;
	repositoryRid: string;
	versions: Map<string, SdkVersionRecord>;
};

const cid = (s: string) => Buffer.from(`fossantir:${s}`).toString("base64");

const packages = new Map<string, SdkPackageRecord>();

const generatorVersions: Record<string, string[]> = {
	NPM: ["2.6.0", "2.5.2", "2.4.1"],
	PYTHON: ["2.1.0", "2.0.3"],
	CONDA: ["2.1.0", "2.0.3"],
	PYPI: ["2.1.0", "2.0.3"],
	MAVEN: ["0.9.0"],
};

const packageNamePattern =
	/^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/;

const ridList = (value: unknown) =>
	Array.isArray(value)
		? value
				.map((item) =>
					typeof item === "string"
						? item
						: Object.values((item ?? {}) as Args).find(
								(v) => typeof v === "string",
							),
				)
				.filter((rid): rid is string => typeof rid === "string")
		: [];

const metadata = (rid: string, time: string) => ({
	__typename: "ResourceMetadata",
	_id: cid(`ResourceMetadata:${rid}`),
	rid,
	modified: { time },
});

const entity = (
	ridKey: string,
	typeKey: string,
	typename: string,
	rid: string,
	time: string,
) => ({
	__typename: typename,
	_id: cid(`${typename}:${rid}`),
	[ridKey]: rid,
	[typeKey]: {
		__typename: typename.replace(/DataScope.*$/, ""),
		_id: cid(`${typeKey}:${rid}`),
		rid,
		metadata: metadata(rid, time),
	},
});

const dataScopeNode = (record: SdkVersionRecord) => {
	const ontology = (record.dataScope.ontology ?? record.dataScope) as Args;
	const time = record.createdAt;
	return {
		__typename: "ThirdPartyApplicationOntologyDataScope",
		ontologyRid: ontology.ontologyRid ?? explicitNull,
		objectTypeCount: ridList(ontology.objectTypes).length,
		objectTypesV2: ridList(ontology.objectTypes).map((rid) =>
			entity("objectTypeRid", "objectType", "ObjectTypeDataScopeEntry", rid, time),
		),
		linkTypesV2: ridList(ontology.linkTypes).map((rid) =>
			entity("linkTypeRid", "linkType", "LinkTypeDataScopeEntry", rid, time),
		),
		actionTypesV2: ridList(ontology.actionTypes).map((rid) =>
			entity("actionTypeRid", "actionType", "ActionTypeDataScopeEntry", rid, time),
		),
		interfaceTypes: ridList(ontology.interfaceTypes).map((rid) =>
			entity(
				"interfaceTypeRid",
				"interfaceType",
				"InterfaceTypeDataScopeEntry",
				rid,
				time,
			),
		),
		functionsV2: ridList(ontology.functions).map((rid) => ({
			...entity("functionRid", "function", "FunctionDataScopeEntry", rid, time),
			functionVersion: { functionVersionString: "0.1.0" },
		})),
	};
};

const subSdk = (typename: string, generator: string, time: string) => ({
	__typename: typename,
	status: {
		__typename: "ThirdPartyApplicationSdkStatus_Success",
		succeededAt: time,
	},
	generatorVersionV2: { version: generator },
});

const versionNode = (pkg: SdkPackageRecord, record: SdkVersionRecord) => ({
	__typename: "ThirdPartyApplicationStandaloneSdkVersion",
	_id: cid(`ThirdPartyApplicationStandaloneSdkVersion:${pkg.rid}:${record.version}`),
	rid: `${pkg.rid}.${record.version}`,
	packageName: pkg.packageName,
	version: record.version,
	npmSdk: record.npm
		? subSdk("ThirdPartyApplicationNpmSdk", record.npm, record.createdAt)
		: explicitNull,
	condaSdk: record.conda
		? subSdk("ThirdPartyApplicationCondaSdk", record.conda, record.createdAt)
		: explicitNull,
	dataScope: dataScopeNode(record),
	created: { time: record.createdAt },
});

const sortedVersions = (pkg: SdkPackageRecord) =>
	[...pkg.versions.values()].sort((a, b) =>
		b.createdAt.localeCompare(a.createdAt),
	);

const packageNode = (pkg: SdkPackageRecord) => ({
	__typename: "ThirdPartyApplicationStandaloneSdkPackage",
	_id: cid(`ThirdPartyApplicationStandaloneSdkPackage:${pkg.rid}`),
	rid: pkg.rid,
	packageName: pkg.packageName,
	repository: {
		__typename: "LocalArtifactsRepository",
		_id: cid(`ArtifactsRepository:${pkg.repositoryRid}`),
		rid: pkg.repositoryRid,
	},
	thirdPartyApplicationStandaloneSdkVersions: (args: Args) => ({
		__typename: "ThirdPartyApplicationStandaloneSdkVersionPage",
		values: sortedVersions(pkg)
			.slice(0, Number(args.pageSize ?? 50))
			.map((record) => versionNode(pkg, record)),
		nextPageToken: explicitNull,
	}),
	thirdPartyApplicationStandaloneSdkVersion: (args: Args) => {
		const record = pkg.versions.get(String(args.version));
		return record ? versionNode(pkg, record) : explicitNull;
	},
});

const repositoryPackages = (repositoryRid: string) =>
	[...packages.values()].filter((pkg) => pkg.repositoryRid === repositoryRid);

export const osdkRepositoryFields = (repositoryRid: string) => ({
	thirdPartyApplicationStandaloneSdkPackages: (args: Args) => ({
		__typename: "ThirdPartyApplicationStandaloneSdkPackagePage",
		values: repositoryPackages(repositoryRid)
			.slice(0, Number(args.pageSize ?? 50))
			.map(packageNode),
		nextPageToken: explicitNull,
	}),
	thirdPartyApplicationStandaloneSdkPackage: (args: Args) => {
		const pkg = repositoryPackages(repositoryRid).find(
			(item) => item.packageName === args.packageName,
		);
		return pkg ? packageNode(pkg) : explicitNull;
	},
});

export const osdkNestedTypenames = new Set([
	"LocalArtifactsRepository",
	"ThirdPartyApplicationStandaloneSdkPackage",
]);

const generatorVersion = (input: unknown, type: string) => {
	if (!input || typeof input !== "object") return undefined;
	const given = (input as Args).generatorVersion;
	return typeof given === "string" ? given : generatorVersions[type][0];
};

export const osdkSdkResolvers = {
	createThirdPartyApplicationStandaloneSdkV3: (args: Args) => {
		const repositoryRid = String(args.artifactsRepositoryRid ?? "");
		const packageName = String(args.packageName ?? "");
		const version = String(args.version ?? "");
		if (!packageNamePattern.test(packageName))
			return {
				__typename:
					"CreateThirdPartyApplicationStandaloneResult_InvalidApplicationPackageName",
				packageName,
				reason: "Package names must be lowercase npm package names.",
			};
		const existing = repositoryPackages(repositoryRid).find(
			(pkg) => pkg.packageName === packageName,
		);
		if (existing?.versions.has(version))
			return {
				__typename: "CreateThirdPartyApplicationStandaloneResult_SdkAlreadyExists",
				packageName,
				repositoryRid,
				sdkVersion: version,
			};
		const pkg = existing ?? {
			rid: `ri.third-party-applications.main.sdk-package.${repositoryRid.split(".").pop()}-${packageName.replace(/[^a-z0-9]+/g, "-")}`,
			packageName,
			repositoryRid,
			versions: new Map(),
		};
		packages.set(pkg.rid, pkg);
		const npm = generatorVersion(args.npm, "NPM");
		const conda = generatorVersion(args.conda, "CONDA");
		const record: SdkVersionRecord = {
			version,
			dataScope: (args.dataScope ?? {}) as Args,
			npm: npm ?? (conda ? undefined : generatorVersions.NPM[0]),
			conda,
			createdAt: new Date().toISOString(),
		};
		pkg.versions.set(version, record);
		return {
			__typename: "CreateThirdPartyApplicationStandaloneResult_Success",
			sdkVersion: versionNode(pkg, record),
		};
	},
	thirdPartyApplicationStandaloneSdkPackage: (args: Args) => {
		const pkg = packages.get(String(args.rid ?? ""));
		return pkg ? packageNode(pkg) : explicitNull;
	},
	sdkGeneratorVersions: (args: Args) => ({
		__typename: "ThirdPartyApplicationSdkGeneratorVersionPage",
		values: (generatorVersions[String(args.type ?? "NPM")] ?? [])
			.slice(0, Number(args.pageSize ?? 50))
			.map((version) => ({
				__typename: "ThirdPartyApplicationSdkGeneratorVersion",
				version,
			})),
		nextPageToken: explicitNull,
	}),
};
