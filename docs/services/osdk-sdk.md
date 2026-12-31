# osdk-sdk

file: `server/services/osdk-sdk.ts`, prefix `/fossantir/api/osdk`. it generates ontology SDK packages with the official `@osdk/foundry-sdk-generator` and publishes them to an artifacts repository's npm layout. no bundle calls it. the Developer Console's SDK pages would use the GraphQL mutation `createThirdPartyApplicationStandaloneSdkV3`, but their chunks are missing from the corpus, so this is a fossantir route. the user guide is `docs/guides/osdk.md`.

## routes

- `POST /sdks/generate` with `{repositoryRid, packageName, version, ontology?, objectTypes?, actionTypes?, queryTypes?, linkTypes?, interfaceTypes?}`. it returns `{packageName, version, repositoryRid, registry, install}`.
  - 400 `Osdk:InvalidPackageName` for a name that is not a lowercase npm name with an optional scope, `Osdk:InvalidVersion` for a version that is not semver, `Osdk:InvalidDataScope` when a list holds something other than api names, `Osdk:EmptyDataScope` when every list is empty.
  - 404 `Artifacts:RepositoryNotFound`, 409 `Osdk:SdkVersionAlreadyExists`, 409 `Osdk:GenerationInProgress` while another generation runs.
  - 500 `Osdk:SdkGenerationFailed` with the last 4000 characters of the generator's output in `parameters.log`.
- `GET /sdks/{repositoryRid}?packageName=` returns `{packageName, versions, registry}`.

## how it runs

1. it mints a personal access token for the caller with a ten minute expiry (`issueShortLivedToken` in `multipass.ts`).
2. it runs `@osdk/foundry-sdk-generator` 2.94.0 with `generatePackage` against `http://127.0.0.1:$PORT` in a temporary directory. the generator is an exact devDependency in `package.json`, so `bun install` puts it at `node_modules/.bin/foundry-sdk-generator` and the server runs that copy with no network access. only when that file is missing does it fall back to `bunx @osdk/foundry-sdk-generator@2.94.0`. `FOSSANTIR_OSDK_GENERATOR` replaces the command, split on spaces, for example `node /opt/osdk/node_modules/@osdk/foundry-sdk-generator/bin/foundry-sdk-generator.mjs` on a host without npm access. the token is passed on the command line, so it is visible to other local users for the few seconds the generator runs.
3. it packs the output as an npm tarball with the `package/` root and stores it through `publishNpmTarball` in `artifacts.ts`, which writes the packument with `dist.tarball`, `dist.integrity` (sha512) and `dist.shasum`. the tarball url starts with `FOSSANTIR_PUBLIC_URL`, or the request origin when that is unset.
4. it deletes the token and the temporary directory.

## tests

`server/test/osdk-sdk.test.ts` uses a fake generator (`server/test/fixtures/fake-osdk-generator.ts`) and checks publishing, the packument, the tarball contents, version conflicts, input validation, generator failures and the ontology `fullMetadata` and `metadata` routes. the real generator, `npm install` from the registry, `tsc` over the generated types and the calls themselves are covered by `examples/osdk-smoke/generated.ts` against a running server.
