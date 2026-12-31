# foundry-metadata

prefix `/foundry-metadata/api`, service `schemaService`. endpoint paths and method names were read from the conjure client in the bundles. no captured bodies exist, so shapes are inferred from client usage.

- `GET /schemas/datasets/{datasetRid}/branches/{branchId}` returns `{ branchId, schema, versionId }`, or 204 when the dataset has no schema. `schema` is `{ fieldSchemaList, primaryKey, dataFrameReaderClass, customMetadata }`, and each field is `{ name, type, nullable, customMetadata }`.
- `GET .../branches/{branchId}/all` returns an array with that same entry.
- `POST .../branches/{branchId}` (putSchema) replaces the stored fields and returns `{ transactionRid, versionId }`.
- `DELETE .../branches/{branchId}` removes the stored schema.
- `PUT .../carryOverSchema` returns `{ transactionRid, versionId, schema }` for the branch or null fields when no schema exists.
- `POST /schemas/batch/schemas` takes `[{ datasetRid, branchId }]` or ontology datasource keys containing `datasetAndBranchId`, `endTransactionRid` and `versionId`. It returns `{ entries: [{ key, value }] }`, where `key` is the original request key and `value` is the same entry as getSchema or `null` for unknown datasets.
- `GET /schemas/ping`.

`versionId` is a uuid-shaped hash of the field list. Data normally comes from `schemaOf` in `server/lib/store.ts`, and putSchema mutates that store in memory. When a batch key or direct read supplies `endTransactionRid`, the handler rebuilds a point-in-time schema from visible committed CSV files after the last snapshot up to that transaction. That gives builder and ontology datasource loaders the columns that existed at the referenced transaction while keeping flat dataset/branch keys working.

## dataset view metadata

`GET /metadata/datasets/{datasetRid}/branches/{branchId}/view?namespaces=foundryColumnMetadata` returns `{ [namespace]: { [columnName]: {...} } }`. the dataset preview sends this on load. the column map lists every schema column, with `{}` for a column that has no metadata yet.

- `GET .../view/namespace/{namespace}` returns the same column map for one namespace.
- `POST .../view/namespace/{namespace}?replace=true|false` writes `{ [columnName]: {...} }`. without `replace=true` each column merges into the stored entry, and the response is 204. the column editor sends `description` and `typeclasses` this way.
- a body that is not a JSON object returns 400 `Default:InvalidArgument`.

Stored values live in the kv table under namespace `foundry-view-metadata`, keyed `{datasetRid}@{branchId}` for head metadata, `{datasetRid}@{branchId}@{endTransactionRid}` for transaction-scoped writes and `{datasetRid}@{branchId}#{versionId}` for immutable version reads, so they survive restarts. `GET .../view/{endTransactionRid}/latestid` returns a version id for the transaction-scoped metadata snapshot, and later reads with `versionId` return that snapshot even after head metadata changes.

`POST /metadata/batch/namespaced-dataset-view-metadatas` accepts an array of `{ datasetRid, branchId, namespace, endTransactionRid?, versionId? }` and returns `{ entries: [{ key, value }] }`. The original key is preserved so the client dataloader can match responses. `foundryColumnMetadata` values are expanded to every schema column at the requested transaction, using `{}` for columns without metadata.
