# fusion-file-conversion

Handles backend file conversions for Fusion, such as parsing uploaded Excel spreadsheets.

The `FusionExcelService` routes `/excel/import-from-salt`, `/excel/import-from-salt/v2`, and `/excel/trigger-import-from-salt` accept `filename`, `parent`, and `saltRid` query parameters. V2 also accepts repeated `markings`. Both `/fusion/api` and `/fusion-file-conversion/api` read the persisted blob, convert every worksheet with the shared workbook converter, and write the Fusion document through the existing store. Tests verify the worksheet name and imported values. `GET /excel/ping` checks postgres connectivity before returning `"pong"`. The operation extractor maps `FusionExcelService` to `fusionFileConversionApi`. The test covers two different workbooks, multiple sheets, persisted document contents and missing salt identifiers. V2 additionally verifies filename-derived naming, parent placement, and preservation of a real marking granted to the importing principal. All four assigned operations have successful PostgreSQL-backed traces; ping performs a database connectivity query, and their inventory rows are refreshed. The file-conversion service now forwards only the exact supported salt-import and ping routes, leaving unknown subpaths unhandled.

`POST /excel/trigger-import` on the file-conversion endpoint takes raw workbook bytes and `filename`, converts them, persists the resulting document, and returns an upload ID. The test follows that ID through the websocket completion message and reads the document back. Conversion currently completes synchronously; the websocket reports the completed job.

## Endpoints

- `POST /fusion-file-conversion/api/excel/trigger-import/v2`: Accepts a multipart file upload containing an Excel document. Instead of blocking until conversion completes, it enqueues an asynchronous conversion job and immediately returns an `uploadId`.
- `GET /fusion-file-conversion/ws`: the bare endpoint key upgrades through the shared inert websocket shim.
- `GET /fusion-file-conversion/ws/<uploadId>`: A WebSocket endpoint. The client establishes a connection using the `uploadId` obtained from the API endpoint.

## Websocket Messages

Once the WebSocket connects, the server emits JSON messages reporting the conversion progress in the exact format the frontend expects:
- `{ type: "totalSheets", totalSheets: number }`: Emitted once, indicating how many sheets need to be processed.
- `{ type: "completedSheets", completedSheets: number }`: Emitted for each sheet processed, incrementing up to `totalSheets`.
- `{ type: "importCompleted", documentRid: string, rid: string, totalSheets: number }`: Emitted upon successful conversion, yielding the resource RIDs for the newly created documents.
- `{ type: "importFailed", errorName: string }`: Emitted if processing fails.
