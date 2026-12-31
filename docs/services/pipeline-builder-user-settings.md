# Pipeline Builder user settings

`GET` and `PUT /eddie/api/pipeline-builder-settings` read and merge the signed-in user's preferences in PostgreSQL. A new user starts with curved edges. The same handler serves the operation inventory's `/ai-fde/api` base.

`server/test/pipeline-builder-user-settings-065.test.ts` calls both operations at `/ai-fde/api`, checks partial updates preserve existing preferences, and compares the read-back with the per-user `eddie/builder-user-settings:{userId}` PostgreSQL KV record. The client contract takes the settings object directly and returns the merged settings. There is no captured response body for this service.
