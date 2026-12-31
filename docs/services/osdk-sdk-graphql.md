# osdk-sdk-graphql

Ontology SDK generation for Developer Console applications runs through the GraphQL gateway. `server/services/osdk-sdk-graphql.ts` holds the resolvers and an in-memory store of SDK packages keyed by artifacts repository, and `server/services/osdk-sdk-queries.ts` holds the six persisted operations from bundle `431094cf…`, each with the fragments it needs. `server/services/osdk-sdk-graphql.test.ts` covers them.

## Operations

- `5d5ed282…:GenerateSdkVersion` calls `createThirdPartyApplicationStandaloneSdkV3(artifactsRepositoryRid, packageName, version, dataScope, npm, conda)`. It returns `CreateThirdPartyApplicationStandaloneResult_Success` with the new `sdkVersion`, `_SdkAlreadyExists` when that package already has the version, and `_InvalidApplicationPackageName` when the name is not a lowercase npm package name. Generation finishes at once, so the npm or conda sub-SDK status is `ThirdPartyApplicationSdkStatus_Success`. When neither `npm` nor `conda` is passed, an npm SDK with the newest generator is recorded.
- `5d5ed282…:PublishSdkQuery` reads the latest version of a package plus `sdkGeneratorVersions` for `NPM` and `PYTHON`.
- `65123f7f…:GetRepositorySdkVersionsWithMetadataAndDataScopeQuery` and `65123f7f…:GetSdkVersionDataScopeAndMetadataQuery` read `artifactsRepository.thirdPartyApplicationStandaloneSdkPackages` and `thirdPartyApplicationStandaloneSdkPackage(packageName)`. The data scope echoes the input `ontology` scope as `objectTypesV2`, `linkTypesV2`, `actionTypesV2`, `interfaceTypes` and `functionsV2`.
- `a99215db…:GetSdkGeneratorVersionsForRangeQuery` lists generator versions. The list is fixed: npm `2.6.0`, `2.5.2`, `2.4.1` and python `2.1.0`, `2.0.3`. Semver ranges are ignored.
- `thirdPartyApplicationStandaloneSdkPackage(rid)` at the root serves the existing `GetOntologySdk`, `OntologySdkQuery`, `StandaloneSdkStatusQuery` and `GenericDocsHeaderQuery` shapes.

`artifactsRepository` now always returns a `LocalArtifactsRepository` node, even for a rid that is not a code repository, so SDK packages can live in any repository rid an application points at. The gateway calls function-valued fields on `LocalArtifactsRepository` and `ThirdPartyApplicationStandaloneSdkPackage` nodes with their arguments, which is how the paged version and package fields work.

## Limits

The store is in memory and empties on restart. No package artifact is built, so the SDK cannot be installed from npm. The REST route in `docs/services/osdk-sdk.md` does build and publish one. The Developer Console pages that send these operations cannot mount, because their chunks are listed in `docs/reference/unfetchable-chunks.json`, so only the tests exercise them.
