# Geotime spec info

`GeotimeSpecInfoService` is reached by the client through `eddieApi` (`/eddie/api/geotime-spec/...`) and resolves under `/ai-fde/api/geotime-spec/...` in the operation scoring; `server/services/geotime-spec-info.ts` answers both prefixes.

Reads use `geotime_datasources` registrations (config keys `pipelineRid`, `namespaceRid`, `targetDestinationId`, `sourceSystemSpecId`, `sourceSystemSpecDisplayName`, `shouldUseMpx`, `remoteGothamId`, `delegatedSecurityRid`) and `geotime_catalog` schemas, filtered by Compass read access:

- `{pipelineRid}/should-use-mpx` is true when a registration of that pipeline sets `shouldUseMpx`.
- `{pipelineRid}/all-target-destinations`, `all-target-destinations-v2` and `-v3` return `{localDestination, remoteDestinations, remoteTargetsEnabled}`. The local destination lists the writable Compass projects as `availableNamespaces`; there are no remote gothams.
- `observation-spec` returns `observationSpecInfos` keyed by schema id, `observation-spec-id` returns `{ids}` and `observation-spec/{id}` one info or 404.
- `source-system-spec-id` returns `{ids: [{id, displayName, delegatedSecurityRid}]}` from registrations.
- `source-system-spec/security`, `security-v2` and `batch/security` write `delegatedSecurityRid` into the matching registrations (write access to the dataset, read access to the security resource) in one transaction.
- `local-namespaces-for-remote-gothams` maps `remoteGothamIds` to the namespaces of registrations tagged with that gotham.
- `token-for-services` mints a short-lived signed session token for a writable destination namespace.

Response shapes are inferred from the client bundle (`localDestination`, `remoteDestinations`, `availableNamespaces`, `observationSpecInfos`, `ids`). Test: `server/test/geotime-spec-info.test.ts`.
