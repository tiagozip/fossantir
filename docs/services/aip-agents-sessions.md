# AIP Agents sessions

The Sessions service uses the existing PostgreSQL `aip-agents` session KV store. Inline creation and agent sandbox creation, metadata, inline/linked agent lookup, title updates and all four deletion forms are exercised by `aip-agents-sessions-live.test.ts`. Mutations are persisted before their response completes. Agent-scoped operations reject mismatched agents. Deletion removes the session and its files; the local implementation does not distinguish trash from hard deletion.

Filesystem upload consumes octet-stream request bytes and `filePath`/`mediaType` query parameters. Listing returns `{files: [{path, mediaType, size}]}` and read takes `{filePath}` and returns the original bytes. Files are stored as base64 within the existing session, not on the host filesystem. Traversal paths are rejected.

RAG context reads the requested node's saved input contexts and searches uploaded file names and text, returning matching documents. This is local lexical search, not embedding retrieval. The additional file-document fields are inferred locally; no matching capture exists.

Inline streaming uses the existing agent tool loop and configured provider, retaining its nodes and tool results in PostgreSQL. Tests run this against a local fake provider and assert generated text and persisted output. Success shapes not present in captures remain inferred from the bundle callers.
