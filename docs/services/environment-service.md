# EnvironmentService

The vector implementation persists profiles and per-branch environment selections in PostgreSQL. Package listings combine the built-in Python catalog with uploaded Conda artifacts. Package V2 filtering, default pins, unpinnable package discovery, profile eligibility, workbook profile environments, resolved and pinned environments, resets, Spark profiles, and backing-repository statuses derive from those stores rather than fixed envelopes.

`GET /workbooks/{rid}/branches/{branch}/environment` and `environmentv2` return the selected environment, including profile bootstrap dependencies, direct overrides and resets. Both available-environment versions read the same persisted profile catalog. A direct Vector environment accepts the client's `backingRepositoryRids`, `bootstrapCondaDependencies`, and `condaDependencies` fields. Resolution currently selects requested versions and reports them as `{name, version}`; it does not run a SAT solver.

`server/test/environment-service.test.ts` traces the package POSTs and workbook routes under `/vector/api`. It checks that an uploaded Conda version appears in a filtered catalog, language selection changes the unpinnable package list, backing repositories are classified as available or missing, and resets clear persisted Spark and pin settings.

The control-panel environment operations read platform bootstrap, Apollo labels, and ITAR status from the persisted enrollment record.
