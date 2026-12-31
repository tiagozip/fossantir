# UpgradeService

All seven bundle operations are served under `/repository-bootstrapper/api/upgrade` by `repository-upgrades.ts`. The more-specific prefix keeps them ahead of the bootstrapper catch-all.

The local supported migration replaces deprecated Python 3.9 runtime declarations with 3.11 in repository files. Repository and task requests create/reuse the existing intervention upgrade branch and Stemma PR, then commit actual file changes. Unknown task types are rejected; `PYTHON_39_UPGRADE` and `python-39-upgrade` are accepted local task identifiers. Clean repositories return INELIGIBLE. PR upgrades refresh OPEN PR branches and reject closed/missing PRs. This is not a general remote template-upgrade executor.

Need-upgrade computes from branch files. Auto-upgrade status reads persisted code-repository settings. Open/latest PR lookups use the existing Stemma table through the interventions service. The bundle operation signatures are known; response bodies preserve existing local intervention shapes because no capture exists.

`server/test/repository-upgrades.test.ts` calls all seven operations and checks actual branch contents, PR identity, eligibility and settings changes. Tracing records PostgreSQL or shared code-repo memory for every successful operation.

The test file names each operation path under `/repository-bootstrapper/api/upgrade/...`, so operation coverage tooling can match all seven rows. Need-upgrade's trace evidence is shared `lib/code-repo` memory written by repository commits.
