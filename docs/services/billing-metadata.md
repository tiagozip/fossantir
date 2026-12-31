# Billing metadata

`BillingMetadataService` uses `/usage-aggregator/api`. Enrollment metadata and the enrollment/project invoiced-dimension eras (including v2) read the existing `usage-aggregator:billing-metadata` PostgreSQL kv namespace. Project policies use `project:<rid>` keys. Responses include persisted currency configuration or `{eras: [{startInclusive, endExclusive, value}]}`.

`server/test/billing-metadata-ops104.test.ts` seeds distinct enrollment and project policies and explicitly exercises each path. The previous operation inventory missed paths constructed by a suffix loop. No captured billing response exists.
