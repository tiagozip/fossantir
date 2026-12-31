# Global monitors

`POST /data-health/api/monitoring/global/statuses` and the inventory alias `/ai-fde/api/monitoring/global/statuses` share the existing data-health rule store and evaluation engine. The actual bundle creates this client with `dataHealthApi`; the operation inventory's `aiFdeApi` mapping is unresolved.

Reports contain `monitorRuleRid`, `monitorName`, `target: {rid, type}`, a Conjure `status` union (`passing` or `firing` with severity), and `statusUpdatedAt`. Reports reflect latest rule evaluations. Target rids, target types, project/folder ancestry and status/severity filters run before limit/pageToken pagination. Only existing dataset-backed rules can currently generate reports. Sort directives are not yet implemented. There are no captured response bodies for this service.

`server/test/data-health.test.ts` creates passing and firing rules, checks pagination and severity filtering through the inventory alias, and deletes the rules.
