# resource renderer

`resourceRendererApi` uses `/resource-renderer/api`. the extracted `WebpageRendererService` client declares four endpoints.

| method | path | response |
| --- | --- | --- |
| POST | `/render/submit` | a JSON string containing the allocated preview rid |
| GET | `/render/{previewRid}/status` | `{status, duration: {start, end}, error?}` |
| GET | `/render/{previewRid}/download` | an `application/octet-stream` PDF or PNG payload when `SUCCEEDED`, or a 409 error |
| PUT | `/render/{previewRid}/cancel` | no content, with status 204 |

contract evidence is in `bundles/frontend/363455e0cd802f75f4b185e639336c9f2c4a5c48192a67b08287b6b5072edb37.js`. its Notepad export polling code reads `status`, `error.errorCode`, `error.errorName`, `error.errorInstanceId`, and `duration.start` and `duration.end`. the client recognizes `QUEUED`, `PREPARING`, `RENDERING`, `SUCCEEDED`, `FAILED`, `CANCELED`, and `UNREACHABLE`. the download contract requests `application/octet-stream`. there are no captured responses for this service.

submissions retain the request and shared store user's id in an in-memory map. an optional `resourceRid` is checked against the shared store. unknown resource and preview rids return Conjure-style 404 errors. unknown paths and unsupported methods fall through to the router.

a submission creates a `SUCCEEDED` preview with a single-page PDF, or a 1x1 PNG when the request asks for PNG output, and records `duration.start` and `duration.end`. `GET /render/{previewRid}/download` serves those bytes as `application/octet-stream`. cancel changes an existing preview to `CANCELED`, removes its bytes and error, and causes subsequent download requests to return `WebpageRenderer:PreviewNotReady` with status 409. no headless browser renders the target URL. previews disappear when the process restarts.

legacy `ResourceRendererService` endpoints are implemented and operate on the same in-memory map: `/{previewRid}/metadata` returns a basic JSON object (`{pageCount: 1, title}`), `/{previewRid}/stream` serves the bytes (like `/download`), `/report/{resourceRid}` returns the string preview rid, and `/v2/report/{resourceRid}` returns `{type: "renderStarted", renderStarted: {previewRid}}`. `/{previewRid}/status`, `/{previewRid}/cancel` (POST), and `/{previewRid}/force-finish` are also implemented.

validation uses the submit, status, cancel, and download routes, including PDF and PNG downloads, post-cancel 409 responses, missing-preview errors, unknown-resource errors, and legacy report submission and status routes. `biome check server/services/resource-renderer.ts` passes.

HTTP validation on port 6252 passed submission, succeeded status, PDF and PNG downloads, cancellation, canceled status, post-cancel download conflict, missing-preview errors, and unknown-resource errors. the router logged no skip messages. biome passed.

a preview belongs to the user who submitted it. anyone else who is not an admin gets the same 404 as for an unknown preview.
