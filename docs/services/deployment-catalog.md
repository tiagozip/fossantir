# Deployment catalog service

`server/services/deployment-catalog.ts` implements `DeploymentCatalogService` below the `foundryml` base, `/foundry-ml/api/deployment/catalog/v1`. The paths, `pageStartToken`/`pageSize`, `{tagId}` and the `FoundryMl:DuplicateObjectiveVersionName` error come from the client.

Releases are stored in the persistent-state store (`deployment-catalog/releases`). Creating a release requires an existing objective submission whose model version came from the local model training store. Each release keeps a snapshot of that trained version.

- `POST /objective/{objectiveRid}/releases/v2` with `{ submissionRid, releaseName, releaseDescription, configuration? }` creates a release and rejects duplicate names within an objective. The client sends `releaseName` as `{ type: "unrestrictedName", unrestrictedName }` and reads `name`, `creationDate`, `creationUserId` and `tags` from every returned release.
- `GET /releases/v2` returns newest-first `{ values, nextPageStartToken }` using an offset token.
- `POST /releases/tag/{releaseRid}` with `{ tagId }` adds a tag; `GET /releases/tag/{tag}/latest/v2` returns the newest tagged release.
- `GET /releases/{releaseRid}/v2`, `/execution-plan` and `/environmentConfigurations` read stored release fields.
- `GET /releases/{releaseRid}/download` and `POST /download/model` with `{ modelVersionRid }` stream the stored model artifact as JSON with an octet-stream content type.

`server/test/deployment-catalog.test.ts` calls all nine operations and checks the second page, per-release configuration, objective scoping, model artifact bytes, persisted tags and that the latest tag changes when a newer release is tagged. All successful calls trace either a PostgreSQL write or release-map read; the binary download reads the trained version snapshot rather than returning fixed bytes. Response shapes are inferred because there are no captures.
