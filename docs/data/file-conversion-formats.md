# file conversion formats

the upload flow at `/foundry-file-conversion/api/excel/v2/import/{options,new,existing/datasets/{datasetRid}}` now accepts more than workbooks. the handler in `server/services/foundry-file-conversion.ts` picks a reader for each upload and returns the same response shapes as before: sheetNames for options, createdDatasets for new imports and 204 for existing ones.

the format comes from magic bytes first, then from the `fileName` query argument. a file that starts with `PAR1` and ends with `PAR1` is parquet. a file with a `PK` zip header goes to the workbook path. otherwise the extension decides: `csv`, `tsv` and `tab` read as delimited text, `jsonl` and `ndjson` read as one object per line, `json` reads as a top-level array, and `parquet` reads as parquet. anything else keeps the old SheetJS path, so xlsx, xlsm and legacy xls behave as they did.

delimited text takes two optional query arguments. `delimiter` is one character and defaults to a comma, or a tab for tsv files. the value `tab` is an alias for a tab. `quote` is one character and defaults to a double quote. both must be single characters that differ from each other, or the request gets a 400 with `FileConversion:InvalidOptions`. quoted fields may hold delimiters and newlines, and doubled quotes escape the quote character.

json and jsonl objects are flattened with a dot between nested keys, so `{"user":{"name":"ada"}}` becomes the column `user.name`. arrays inside a record are stored as their JSON text. columns are the union of keys in first-seen order, and missing keys become empty cells.

types are inferred per column from the values. booleans give BOOLEAN, integers give INTEGER when they fit in 32 bits and LONG otherwise, and fractional numbers give DOUBLE. a column that mixes integers and fractions becomes DOUBLE. any other mix becomes STRING. delimited text infers types from the text, so `007` is an integer. parquet keeps the types the file declares: small and 32-bit integers map to INTEGER, 64-bit integers map to LONG, floating point and decimal map to DOUBLE, and everything else maps to STRING except BOOLEAN, DATE and TIMESTAMP.

parquet is read by duckdb. the upload is written to a scratch folder under the data directory for the length of the call and removed afterwards, because the duckdb instance only reads files inside that directory.

malformed input returns a Conjure 400 with `errorCode: INVALID_ARGUMENT` and `errorName: FileConversion:MalformedFile`. this covers invalid json, a jsonl line that does not parse, a json file whose top level is not an array, an unterminated quote, a delimited row with more cells than the header, and parquet bytes duckdb cannot open.

the tests live in `server/test/file-conversion-formats.test.ts`, with one fixture per format and the malformed cases. the xlsx fixture comes from `server/lib/xlsx-writer.ts`.

this does not cover streaming large files. every conversion holds the complete file in memory, and the converted table is written to the same in-process store as workbook imports, so it lasts until the server restarts.
