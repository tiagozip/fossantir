# SavedGraphService legacy routes

`/monocle/api/graph` and `/graph/quick-save` share the existing PostgreSQL-backed Monocle graph store with `/graph/v3`. `GET /graph/{rid}` returns the saved graph; `GET /graph/v2/{rid}` exposes its branch and fallback branches at the top level of the graph for legacy consumers. Quick shares have the same expiry and no Compass resource registration as v3 quick shares. Missing graphs return a graph-specific 404. `GET /graph/writePermission/{rid}` requires a live, writable graph and a write decision from the shared resource authorization service.
