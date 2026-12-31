# artifacts drivers

`server/services/artifacts-drivers.ts` implements `ArtifactsDriverService` at `/magritte-coordinator/api/artifacts-drivers`, backed by `magritte_drivers` in postgres (`111_magritte_drivers.sql`).

## endpoints

- `PUT /artifacts-drivers/driver/{sourceId}/{driverCoordinate}` checks write access on the source and upserts the uploaded archive bytes.
- `GET /artifacts-drivers/drivers/{sourceId}` returns `{ driverMavenCoordinates }` sorted from `magritte_drivers`.
- `DELETE /artifacts-drivers/drivers/{sourceId}` validates the entire `driverMavenCoordinates` list, checks write access, and deletes the requested coordinates in one PostgreSQL statement. Malformed lists leave all archives intact; an empty list is a no-op.
- `PUT /artifacts-drivers/drivers/sources/bulk` accepts a list of source IDs (or `{ sourceIds }`) and returns `{ sourceIdToDriverMavenCoordinates }`. It fetches all requested sources in one query, deduplicates repeated IDs, and includes an empty array for a source without archives. The contract test rechecks bulk results and the stored rows after deleting the last coordinate for each source.

The router test verifies archive bytes, replacement at an existing coordinate, multiple coordinates, source isolation, bulk lookup and selective deletion.
