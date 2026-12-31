# marble-server

`marble-server` serves vector map tiles (`.mvt` format) for basemaps and geospatial layers used in Foundry's mapping applications.

The frontend rewrites URLs matching `/marble-server/api/web/` to `/marble-server/api/` and expects to fetch `.mvt` vector tiles.

## Endpoints

- `GET /marble-server/api/tiles/v1/mvt/:layer/:z/:x/:y.mvt`
  - Inferred shape: MVT format or `204 No Content`.
  - Currently implemented to return `204 No Content` because fossantir does not have mapping vector tile data. This prevents `404 Not Found` errors in the browser console and allows Deck.gl/Mapbox to cleanly render empty tiles without failing.
