# unified management metrics

`UnifiedManagementMetricsService` is mounted under `/ai-fde/api/unified-management-metrics`. The bundle supplies three method/path contracts and integer/double metric value variants, but no captures or concrete request interface were available.

- `GET /available` detects metrics recorded by the existing server telemetry registry.
- `POST /metrics` reads that registry (or a readable `owningRid`), filters metric names via `metrics`, and respects `fromInclusive`/`toExclusive`. It returns `{ metrics: [{ id, values }] }` using existing telemetry series shapes.
- `GET /tile-source-buckets` groups the existing tiles2 source configuration by supported data format. It never contacts upstream tile servers.

Tests record requests, read their counter samples, filter missing metrics, and change the tiles2 grid configuration. This is local telemetry; deployment-specific infrastructure metrics not recorded locally are absent rather than fabricated.
