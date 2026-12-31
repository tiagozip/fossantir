# integration observability

`IntegrationObservabilityService` is served by `/ai-fde/api/integration/observability/latest` and `latestV2`. Both PUT operations query the persisted `geotime_datasources` rows for `integrationRid`, pick the newest indexed point per `entityId` across those datasources, and return `{ observations, errors }`. Each observation carries `entityId`, `timestamp`, a `lonLat` `position` union and `customFields`; each error pairs `{ integration, error }` with `timestamp` and `cause` fields matching the Geotemporal Series Sync Manager table.
