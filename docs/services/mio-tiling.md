# mio tiling

`mioTilingApi` uses `/mio-tiling/api`. the local client uses `MioTilingClient.callEndpoint` rather than the older Conjure `bridge.call` table. the contract and multipart decoder are in `bundles/frontend/96f9e3431b9a0841d72b4444e6f0ab444aa90ea7ad112aa4c9bb97847b75daa2.js`, modules `889648` and `140911`. no captured responses exist for this service.

all routes start with `/media-set-tiling/{mediaSetRid}/items/{mediaItemRid}`.

| method | suffix | behavior |
| --- | --- | --- |
| GET | `/tile/{zoom}/{xParam}/{yParam}` | renders a 256x256 PNG tile from the decoded media item, or a transparent 256x256 PNG when the item cannot be decoded |
| PUT | `/tile-batch` | accepts a coordinate array and returns one multipart part per renderable coordinate |
| POST | `/tile-hint` | remembers coordinate hints in memory and returns 204 |

the client supplies an optional `ReadToken` header and `tilingScheme` query argument. a presented `ReadToken` is verified with the same hmac check as the mio item reads (`server/lib/media-tokens.ts`, minted by mio `read-tokens`, `read-token` and `batch-read-token`), and a token that does not verify gets 403 `MioTilingService:InvalidReadToken` for tile, tile-batch and tile-hint, after the set and item lookup. a request without the header is not rejected, since the client sends it only when it holds one. hints are advisory and do not create tiles.

## tiling

`server/lib/media-tiles.ts` builds a tile pyramid from the raster decoded by `server/lib/raster.ts`. the geometry matches the OpenSeadragon tile source in module `137397` of `5335891197dc...js`: `tileSize` 256, `minLevel` 0, and `maxLevel = max(0, ceil(log2(max(width, height) / 256)))`, so the top level is full resolution and each lower level halves it. decoded rasters and their pyramid levels are cached (16 entries) because decoding is pure JS and would otherwise re-run per tile.

`tilingScheme` selects the projection. `SOURCE` and `PIXEL` cut tiles directly out of pixel space. `SLIPPY` and `SLIPPY_WEB_MERCATOR` reproject into web mercator against the item's geo extent (`metadata.imagery.geo.extent` or `metadata.tiledFormat.geo.extent`), falling back to the world extent at +/-180 and +/-85.05112878. coordinates that fall outside the image or do not intersect the extent are omitted from a batch rather than emitted as zero-length parts, which is what the client's loader does with them anyway.

batch parts are framed as `--mio-tiling-batch-boundary` followed by `Content-Location: z/x/y`, `Content-Type` and `Content-Length` headers, a blank line, the PNG bytes, and a trailing CRLF, terminated by `--mio-tiling-batch-boundary--`. only `Content-Location` is required by the extracted decoder in module `140911`; the other two are supplied anyway.

verified in `server/test/mio-tiling.test.ts` against a local copy of the client's `parseTileBatch`, and in a headless browser: for a 1200x800 upload, levels 0 through 3 serve 1, 2, 6 and 20 tiles, every tile decodes through Chromium's own PNG decoder (the path OpenSeadragon uses) with no errors and full opacity, and the level-3 tiles reassemble into the source image with zero mismatched pixels.

the decoder covers PNG and BMP only. JPEG, TIFF, WebP and GIF uploads are sniffed for dimensions but cannot be decoded, so they still serve transparent blank tiles.

resource lookup reads the same process-local `mediaSets` and `mediaItems` maps as the mio service, plus the exported `metadataFor` for the geo extent. sets and uploaded items created through mio are available to this service until the process restarts. unknown sets and items return `NOT_FOUND` with `MioTilingService:MediaSetNotFound` or `MioTilingService:MediaItemNotFound`. a non-array batch body returns 400 `MioTilingService:InvalidCoordinates`.

an empty batch is still just `--mio-tiling-batch-boundary--` followed by a carriage return and newline, which the extracted client decoder reads as an empty array.
