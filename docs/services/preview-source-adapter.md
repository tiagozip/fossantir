# Preview source adapter

POST `/magritte-coordinator/api/preview/source-adapter` accepts the bundle's `{sourceRid, sourceAdapter}` request. It reads the existing source registry and previews local rows (`rows`, `inlineRows`, or `tables[config.table]` in the source configuration), through the existing inline-row connector. Selection does not silently fall back to another table.

The response is the client union `tableResponseV2`: `{columnSchema: [{columnIdentifier, foundryFieldSchema}], rows: [{cells: [{value}]}]}`. Columns and types are inferred from up to 100 rows. Nulls remain null; other cell values use the string representation consumed by the client. Missing local data returns the union's failure branch. External adapters are not executed by this preview implementation.

`server/test/preview-source-adapter.test.ts` verifies two table selections, inferred types, null handling and unknown-table failure.
