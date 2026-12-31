# MitigationService

`GET /contour/api/mitigation/{parentRid}/warning` reads the existing analysis/reference and row-level-policy stores, optionally scoped by `refRid`. It returns an optional warning string naming paths whose source datasets have row-level access policies; an analysis policy also produces a warning. Missing parents or references return 404. These local mitigation semantics are inferred: bundle `4c673ddf...js` renders the returned value directly in a warning callout, and no captured response supplies specific mitigation rules.

`server/test/contour-mitigation-service.test.ts` checks no-policy, source-policy, single-reference and whole-analysis results. The trace records analysis and reference memory reads and input-dependent output.
