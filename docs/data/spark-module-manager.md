# spark-module-manager

`sparkModuleManagerApi` maps to `/spark-module-manager/api` in `docs/reference/endpoints.json`.

no Conjure service methods or captured responses for this prefix were found in the local corpus. searches covered the endpoint key, service name, base path, case-insensitive Spark/module/version-pin terms, bridge calls, `docs/reference/endpoints.json`, and `server/captured`. the bundles contain GraphQL possible-type declarations for Spark module version pins, but those declarations do not specify REST paths or fields. the endpoints below are local inferred contracts, not verified Foundry contracts.

- `GET /modules` returns `{values: [], nextPageToken: null}` when empty and includes installed local records thereafter.
- `POST /modules` accepts an object with a nonempty string `name`, records it as an installed module, and returns the stored record with `rid`, `createdBy`, `organizationRid`, `createdAt`, `updatedAt`, `installedAt` and `status: "INSTALLED"`.
- `GET /modules/{rid}` reads a record.
- `PUT /modules/{rid}` merges fields while preserving its rid, creator, organization, creation timestamp, install timestamp and installed status.
- `DELETE /modules/{rid}` removes a record and returns 204.

unknown record rids return 404 with `errorCode: NOT_FOUND` and `errorName: SparkModuleManagerService:ModuleNotFound`. invalid bodies return 400. unsupported paths and methods fall through to the existing router. records persist in the postgres `kv` table under `spark-module-manager/modules`. creator and organization come from `server/lib/store.ts`. no external calls occur.

this installs metadata for local Spark modules, but it does not execute code, launch Spark, fetch packages or manage version pins.

validation used `FOSSANTIR_PG=... bun test server/test/spark-module-manager.test.ts server/test/batch-34.smoke.test.ts` against a dedicated postgres database. Playwright Chromium logged in on `PORT=6310`, created a module through `POST /spark-module-manager/api/modules`, listed it through `GET /modules`, and opened `/workspace/compute-module`; the route reached the Compute Modules shell, but that app still logs unrelated missing chunk errors already tracked in `docs/apps/compute-module.md`.
