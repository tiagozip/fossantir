# Data overlays

`DataOverlaysService` reads overlay definitions from the existing namespaced Gaia application configuration. Overlay IDs, names, namespace RIDs and configuration fields therefore reflect user-written PostgreSQL state instead of a canned registry. Single and batch lookup operations resolve that state, including name-to-RID lookup scoped by the `namespaceRid` query parameter.

Refresh operations persist a timestamp per namespace and overlay ID in PostgreSQL. Subsequent reads include that timestamp. The response wrappers (`dataOverlays`, `rids`) are inferred from the batch operation names because no matching captured API bodies are present. `server/test/data-overlays.test.ts` writes a namespaced configuration, resolves it through both endpoint bases and verifies refresh persistence.
