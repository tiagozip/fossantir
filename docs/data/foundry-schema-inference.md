# foundry-schema-inference

prefix `/foundry-schema-inference/api`, service `schemaInferenceService`.

- `POST /datasets/{datasetRid}/branches/{branchId}/schema` returns `{ status, message, data: { foundrySchema, rows, jaggedRows } }`. `status` is `SUCCESS`, `WARN` or `FAIL`. The client reads `data.foundrySchema` and shows `message` as a toast.
- `POST .../validate` returns `{ status, message, data: { rows, jaggedRows } }`.
- `GET /ping`.

Inference reads the header of the dataset's first csv file in the store and sniffs `BOOLEAN`, `INTEGER`, `LONG`, `DOUBLE`, `DATE`, `TIMESTAMP` or `STRING` from the values, with `nullable` set when any value is empty. If there is no csv, it falls back to `schemaOf`, and returns `FAIL` when neither exists. `rows` is the first 10 data rows as string arrays. The schema uses `TextDataFrameReader` with `customMetadata.options.textParserParams` set for a csv parser. The `textParserParams` keys match the exact keys the client expects (`parser`, `charsetName`, `fieldDelimiter`, `recordDelimiter`, `quoteCharacter`, `skipLines`).
