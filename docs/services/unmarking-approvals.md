# Unmarking approvals

The bundles use `jemmaApi` for `/unmarking`. Repository mode writes store `STRICT` or `NEW_UNMARKINGS`; mode reads accept a list of marking IDs and return a map. Branch reads return a map from base branch to approved marking IDs on merged Stemma pull requests.

Set, batch and dismiss record decisions for existing pull requests and attached repository markings. Avenues report each marking's mode and recorded decision. Desired-unmarking validation checks branch approval and treats strict markings as needing a fresh review. Decision writes require administrator and repository write access. After a pull request merges, dismissal is rejected and its branch approval remains readable. These routes track approval state; they do not remove mandatory Compass markings or gate Stemma merges. Request and response details for decision, avenue and validation routes are inferred; no REST captures were found.

`server/test/unmarking-approvals.test.ts` covers all eight operations through the loaded router against Postgres, including approval readback, persisted dismissal, merged-branch scoping, and the change in validation before and after merge. All eight successful operations trace PostgreSQL work.
