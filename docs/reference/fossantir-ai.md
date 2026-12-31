# fossantir ai api

a small rest + mcp surface for ai agents, served from `server/services/fossantir-ai.ts` under `/fossantir/api/ai`. it complements the two existing surfaces rather than repeating them:

- `ai-api.ts` (same prefix) already has `/schema`, `/datasets`, `/datasets/{rid}`, `/query`, `/search`. this file adds the four paths below, the router falls through between the two services so both answer on the same prefix.
- `mcp.ts` (`/fossantir/mcp`) speaks full json-rpc mcp. the `/tools` endpoint here is a plain-json tool manifest for agents that just want http, not the json-rpc transport.

no conjure envelopes, plain json in and out, read-only, no auth (internal/dev).

## endpoints

### GET /fossantir/api/ai/catalog
lists every dataset with rid, name, branches, transaction count, the sql table name, and its column schema. call this first so an agent knows what tables exist before writing sql.

```
curl -s localhost:5173/fossantir/api/ai/catalog
```

```json
{
  "datasets": [
    {
      "rid": "ri.foundry.main.dataset.flights",
      "name": "flights",
      "description": null,
      "branches": ["master"],
      "transactions": 1,
      "table": "flights",
      "schema": [
        { "name": "flight_id", "type": "INTEGER", "nullable": false },
        { "name": "origin", "type": "STRING", "nullable": false },
        { "name": "dest", "type": "STRING", "nullable": false },
        { "name": "delay_min", "type": "INTEGER", "nullable": true }
      ]
    }
  ]
}
```

### POST /fossantir/api/ai/sql
runs a single read-only `SELECT` or `WITH` over the datasets. each dataset is a table named after the dataset (`flights`, `airports`). rows come back as json objects keyed by column, capped at 1000 rows (`truncated` says if more existed). anything that is not a single select is rejected with a 400. this uses the same load-and-query approach as `foundry-sql-server.ts` (parse the dataset csv, type columns from the stored schema, run over an in-memory sqlite); that service does not export its runner, so the logic is replicated minimally here.

```
curl -s -X POST localhost:5173/fossantir/api/ai/sql \
  -H 'content-type: application/json' \
  -d '{"query":"select origin, count(*) as n, avg(delay_min) as avg_delay from flights group by origin order by n desc"}'
```

```json
{
  "columns": ["origin", "n", "avg_delay"],
  "rows": [
    { "origin": "SFO", "n": 1, "avg_delay": 0 },
    { "origin": "JFK", "n": 1, "avg_delay": 12 },
    { "origin": "BOS", "n": 1, "avg_delay": 45 }
  ],
  "rowCount": 3,
  "truncated": false
}
```

joins across datasets work too:

```
curl -s -X POST localhost:5173/fossantir/api/ai/sql \
  -H 'content-type: application/json' \
  -d '{"query":"select f.flight_id, a.city as origin_city, f.dest from flights f join airports a on f.origin = a.code"}'
```

### GET /fossantir/api/ai/openapi.json
an openapi 3.0.3 document describing these four endpoints, so tools can auto-discover the surface.

```
curl -s localhost:5173/fossantir/api/ai/openapi.json
```

### GET /fossantir/api/ai/tools
an mcp-style tool manifest (name, description, json schema, and the http endpoint each maps to) for `catalog` and `sql`, so an mcp client or agent framework can wire them up directly over http.

```
curl -s localhost:5173/fossantir/api/ai/tools
```

## notes on shapes

- `catalog` reads from `../lib/store` (`resources`, `schemaOf`, `branchesOf`, `txnsOf`, `filesOf`), so it stays in sync with every other service and with any datasets pushed into the store at runtime.
- sql column typing: text/integer/real affinity is inferred from the stored foundry schema type, same mapping foundry-sql-server uses. an unmatched join row drops as expected (inner join over the seeded `flights`/`airports` returns 2 rows, since `BOS` has no airport row).
- tested on port 5328: catalog, sql (aggregate + join), ddl rejection, tools, openapi, and the existing `/datasets` path all returned correctly, server reported `services: 74`.
