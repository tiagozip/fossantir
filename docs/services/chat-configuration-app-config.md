# Chat configuration app config

`ChatConfigurationAppConfigService` persists namespace-scoped revisions of `ri.appconfig..chat.config` through the existing app-config store. All fourteen listed operations work at the `aiFdeApi` compatibility mount as well as the original `/chat/api` mount. Schema metadata is in Postgres `app-config-types`; validation checks object content, `validServerRealmMapping` and `translationBlocklistRegexes` types.

The bundle's generated client provides the paths and query argument names. Its editor provides the write intent, scope, payload and revision metadata shapes. No response capture exists. `server/test/chat-configuration.test.ts` covers each operation with assertions on stored content, versions, history and validation.

## shared inferred semantics

Legacy GET document operations use the default namespace `ri.compass.main.folder.0`; scoped PUT operations use their supplied scope. Reset appends an empty-object revision rather than destroying history. Marketplace import accepts `{documentId, scope, content, metadata?}` and appends a revision. Validation accepts `{content}` or, for `/validate`, `{writePayload:{content}}` and returns `{valid, errors}`. Schema responses use JSON Schema. These import/reset/validation/schema bodies are local compatible semantics, not captured contracts. Further field-level validation needs additional client consumers or captures.

The r13 verification exercises all twelve assigned operations, including a router-dispatched lifecycle in an isolated namespace. The tests assert imported content, empty reset content, preserved historical content, filtered history, document listings and schema fields; all twelve successful operations record PostgreSQL work. Paths are explicit in `server/test/chat-configuration.test.ts` for coverage extraction.

The r12 verification exercised all fourteen compatibility operations with the operation tracer: every successful path recorded PostgreSQL work. The direct chat configuration test additionally rejects array/object type mismatches for both known configuration fields; the shared lifecycle checks historical content after import/reset, namespace isolation and optimistic concurrent writes.
