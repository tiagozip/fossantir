# pass

`passApi` is `/pass/api` in `docs/reference/endpoints.json`. No bundle or captured shell calls it, so there is no contract to follow. `server/services/pass.ts` answers `GET /status` and `GET /ping` with `{ status: "ok", uptimeMs }` so the prefix has an owner and a health probe, and every other path falls through to the stub log. If a chunk that calls `passApi` turns up, add its routes here.
