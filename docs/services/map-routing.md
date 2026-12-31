# map-routing

`/fossantir/api/routing` computes shortest routes and travel-time isochrones over a dataset-backed network graph (`server/services/map-routing.ts`). No client bundle in the corpus calls a routing or isochrone service, so these routes are a fossantir extension used by `examples/apps/ops-map`.

## Routes

- `POST /fossantir/api/routing/route` takes `{nodesDatasetRid, edgesDatasetRid, branch, origin, destination, profile, speedKph}`. Defaults are `ri.foundry.main.dataset.airports`, `ri.foundry.main.dataset.flights` and `profile: "driving"`. Returns `{reachable, nodes, legs, distanceKm, durationMinutes, geometry}` where `geometry` is a GeoJSON `LineString` (or `Point` when `origin === destination`, or `null` when unreachable).
- `POST /fossantir/api/routing/isochrones` takes `{nodesDatasetRid, edgesDatasetRid, branch, origin, profile, speedKph, contoursMinutes}` and returns a GeoJSON `FeatureCollection` sorted by `minutes`, with `{minutes, reachableNodes}` on each feature and the convex hull of reachable nodes and partial edges as its geometry.

## Graph model

Node and edge datasets are read through the query executor on each call, so dataset permissions, row-level policies and newly committed transactions apply immediately. Node rows resolve coordinates from `lat`/`lon` (or `latitude`/`longitude`) or a `location`/`geohash` column. Edge rows read `from`/`origin` and `to`/`dest`, optional `distance_km` and `duration_min` overrides, and `one_way` for directed edges; missing distances use great-circle distance and missing durations use the profile speed (`driving` 60, `walking` 5, `cycling` 18, `vessel` 35, `aircraft` 750 km/h).
