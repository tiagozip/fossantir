# Links ontologize jobs

The seven `/ai-fde/api/ontologize/links` operations create, read, list, update and delete persisted link-job configurations. The existing Postgres KV helper stores jobs under `ai-fde/links-ontologize-jobs`; lists filter by `importRid`, and both v2 and original reads share state. Unknown jobs return 404.

Bundle creation fields are `importRid`, `projectRid`, `parentObjectTypeUri`, `linkTypeUri`, `childObjectTypeUri`, `sparkProfiles`, `dsrLoadLevels` and `manuallyEnteredDataFilter`. Updates change the last three fields. The v2 list consumer expects `{jobs}` entries with `ontologizeJobRid`; entries also expose `id` for the update dialog. No matching capture exists. These endpoints manage configuration, not the external migration execution itself.

`server/test/links-ontologize-jobs.test.ts` exercises all seven operations, import isolation, read-after-update and removal. The operation tracer observes Postgres writes and shared service memory reads.
