# phonograph2-export

prefix `/phonograph2-export/api` (`phonograph2ExportApi`). service file: `server/services/phonograph2-export.ts`, workbook writer in `server/lib/xlsx-writer.ts`, tests in `server/test/phonograph2-export.test.ts`. the client contract is `Phonograph2ExportService` in bundle `2e670b52...js`. every endpoint is a `POST`.

## endpoints

| path | request | response |
| --- | --- | --- |
| `/export-object-set-to-excel-v2` | `{ temporaryObjectSetRid, columnOrder?, sort?, objectTypeHandling? }` | xlsx bytes as `application/octet-stream` |
| `/export-object-set-to-excel` | `{ objectSet, columnOrder? }`, where `objectSet` is a definition such as `{ type: "static", static: { objectRids } }` | xlsx bytes |
| `/check-export-object-set-v2` | `{ temporaryObjectSetRid, requestingApplication }` | 204, no body |
| `/check-export-object-set` | same as the export, minus the columns | 204, no body |

## behaviour

- `temporaryObjectSetRid` is looked up in the temporary sets stored by `POST /object-set-service/api/objectSets/temporary`. an unknown rid answers 404 with `errorName: "Default:NotFound"`.
- the set is compiled and queried through `exportObjectSetTables` in `server/services/object-set-service.ts`, one worksheet per object type in the set.
- `columnOrder` is `{ [objectTypeId]: propertyId[] }`. unknown properties are dropped, and an empty or missing entry exports every schema field. `sort` is `[{ propertyId, sortOrder }]`, the same shape the object set service already sorts by.
- `objectTypeHandling.multiplePerSheet.sheets[]` (`{ displayName, objectTypeIds, headers }`) names a type's sheet and replaces its header row when the header count matches the column count. otherwise the sheet is named after the object type and headers are the title-cased property names.
- more than 200,000 objects answers 400 with `errorName: "Phonograph2Export:ExportObjectsLimitExceeded"` and `parameters.maximumExportCountLimit`, the shape the Object Explorer and Insight toasts read.
- numeric and boolean columns are written as typed cells, empty values as blank cells. the workbook is built without a spreadsheet library: a stored zip with deflated parts and inline strings, header row in bold.

## verified

- Object Explorer (`/workspace/hubble`, customers, "View all results", second "Open in" menu, "Export as Excel") posts the temporary set then `export-object-set-to-excel-v2`, receives 200, the client toasts "Download successful." and saves an `.xlsx` that reads back through SheetJS as a `customers` sheet with 15 data rows.

## not verified

- the object view export was not exercised from the object view. the Workshop `multiplePerSheet` path is covered only by the unit test.
- Excel itself was not available, only SheetJS. the parts follow the minimal SpreadsheetML layout.

## notes

- Insight maps chunk 92260 (the download module `384572`) to `c3354df7...js`, which is not in the corpus. `server/index.ts` intercepts this request and serves the Object Explorer chunk (`bea547...js`) with the JSONP callback replaced so Insight can load it.

The legacy and v2 preflight routes resolve the supplied set and count its matching objects using the same export limit as workbook generation, and both are covered in `server/test/phonograph2-export.test.ts`.
