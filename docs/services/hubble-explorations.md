# Hubble explorations

`ExplorationService` operations under `/hubble-server/api/explorations` persist exploration, comparison, layout, default-layout, and object-type configuration state in the PostgreSQL KV store.

Both legacy and v2 exploration operations preserve the supplied object-set version and layout locator. Layout creation returns a `layout` envelope and comparison operations return `comparisonView`, matching client destructuring. Saving a layout or comparison with a `path` creates an `exploration-layout` or `comparison-view` resource in that folder, because the client loads the resource right after saving. Global, personal and workspace default layouts are stored separately. A workspace default wins over a personal one, and a personal one wins over the global one. Unknown referenced layouts return `Hubble:ExplorationLayoutNotFound`.

The response bodies are inferred from the shipped client because no captured Hubble response is available.

`server/test/hubble-explorations.test.ts` uses explicit legacy and v2 route templates so the operation coverage scanner recognizes the calls. It verifies save/update/read round trips, PostgreSQL layout contents, and persisted default selection through router dispatch. All ten previously unlisted layout and v2 operations produce successful PostgreSQL-backed traces.
