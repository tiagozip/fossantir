# CheckIssuesService

`POST /data-health/api/checks/issues` reads persisted incident state produced by the existing check evaluator and issue store. Its RID-keyed response contains issue RIDs only for checks with an incident. `server/test/check-issues.test.ts` evaluates failing checks with and without issue creation enabled and verifies the filtered result. Traces show PostgreSQL reads.
