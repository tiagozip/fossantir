# console and runtime tools

`GET /fossantir/console` serves a standalone dark console with no external assets. it reads datasets and column schemas from `/fossantir/api/ai/catalog`, submits `{query}` to `/fossantir/api/ai/sql`, and renders the returned `columns`, `rows`, `rowCount`, and `truncated` fields. dataset names and cell values are inserted as text.

CSV uploads use the existing data API under `/fossantir/api/data`. the console first posts `{name}` to `/datasets`, then posts the CSV as `text/csv` to `/datasets/{rid}/rows`. the API does not implement a POST on the bare prefix. the form rejects empty files and files larger than 20 MiB before creating a dataset. if the row upload fails, the page remembers the created dataset for a retry with the same name and file. creation and upload are separate requests; a failed upload can leave an empty dataset. uploads are held in the shared in-memory store and disappear on restart.

`GET /fossantir/api/health` returns `{status: "ok", datasets, services, uptimeSeconds}`. datasets is the current dataset count, services lists sorted service filenames without their `.ts` suffix, and uptime is the Bun process uptime rounded down to seconds. the service list is a filesystem inventory, not proof that every module loaded or that dependencies are healthy. underscore-prefixed modules and test files are excluded, matching the router's filename filter.

`GET /fossantir/api/export/{rid}?format=csv` downloads the original CSV bytes. `format=json` downloads an array of objects keyed by CSV header. JSON cells remain strings, including numbers and empty cells, to preserve identifiers and avoid numeric precision loss. quoted commas, escaped quotes, and embedded newlines are supported. exports require exactly one CSV file per dataset; unsupported datasets return 422 instead of silently omitting files. unknown datasets return 404 and unsupported formats return 400. filenames are sanitized and responses use attachment headers.

`GET /fossantir/metrics` serves a small page with a manual refresh button. `GET /fossantir/api/metrics` returns dataset, resource, branch, transaction, file, and schema counts, plus `fileBytes` and `uptimeSeconds`. file bytes are measured from the current UTF-8 file contents, not cached size metadata. the metrics module exports both services.

these tools read the shared store without modifying Foundry handlers. their responses disable caching. each new prefix rejects unsupported methods with 405. no D1 or Discord calls are involved.

## verification

verified with Bun on port 5361 and Playwright's installed chrome-headless-shell at desktop width 1280 and mobile width 390. checked dataset schemas, seed SQL results, SQL error rendering, CSV creation and upload, refreshed catalog counts, CSV download headers, JSON export fidelity, missing dataset and invalid format responses, metrics counts, and mobile overflow. no browser page errors occurred. script-like cell values rendered as text. biome checked all four new service files.
