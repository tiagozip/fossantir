# demo ontology

with `FOSSANTIR_DEMO_DATA=1` the dev server boots with a seeded ontology so you can click a real foundry client against local data with no setup. without it a fresh database has an empty ontology.

## run it

```
FOSSANTIR_DEMO_DATA=1 bun run server/index.ts
```

open http://localhost:5173, it redirects to `/workspace/compass`.

## what's seeded

six object types, all derived from seeded datasets (schema becomes properties, csv rows become objects):

| object type | objects | primary key | notable fields |
| --- | --- | --- | --- |
| customers | 15 | customer_id | name, email, country, segment |
| products | 12 | product_id | sku, name, category, unit_price |
| orders | 24 | order_id | customer_id, product_id, quantity, status |
| events | 24 | event_id | customer_id, event_type, page |
| flights | 3 | flight_id | origin, dest, delay_min, route (derived geoshape) |
| airports | 6 | code | city, lat, lon, location (geohash) |

four link types connect them:

- customers -> orders (customer_id)
- products -> orders (product_id)
- customers -> events (customer_id)
- airports -> flights (origin = code)

so orders is the fact table joining customers and products, events hang off customers, and flights reference airports. `docs/apps/map.md` covers the geo properties and how the Map app draws airports and flight routes.

## test it in the ui

1. **compass** (`/workspace/compass`): the file tree shows the Demo Project with a `datasets` folder (flights, airports) and a `Samples` folder (customers, products, orders, events). the Types facet on the left counts them.
2. **ontology** (left nav -> Ontology, serves `/workspace/hubble`): the object type catalog lists all six. click one to see its objects and properties in the preview pane.
3. **dataset detail**: from compass, click a dataset to see its schema, branches (master) and a transaction.

## test it over the api

object types:

```
curl -s http://localhost:5173/phonograph2/api/objects/types | jq '.[].id'
```

link types (all four):

```
curl -s -X POST http://localhost:5173/ontology-metadata/api/ontology/ontology/bulkLoadEntities -H 'content-type: application/json' -d '{}' | jq '.. | .id? // empty' | grep -E 'orders|events|airport'
```

a dataset's rows as a file:

```
curl -s "http://localhost:5173/foundry-data-proxy/api/dataproxy/datasets/ri.foundry.main.dataset.orders/views/master/data.csv"
```

## how it's wired

- datasets live in `server/lib/store.ts` (flights, airports) and `server/lib/seed-extra.ts` (customers, products, orders, events). `registerExtraSeed()` runs at boot from `server/index.ts`.
- object types and objects are derived from datasets in `server/services/phonograph2-objects.ts` and `server/services/hubble.ts`.
- link types are declared in `server/services/ontology-metadata.ts` (`linkSpecs`) and mirrored as lineage edges in `server/services/hubble.ts` (`edgeDefs`).

to add an object type, add a dataset to `seed-extra.ts`. to add a relationship, add a `LinkSpec` in `ontology-metadata.ts` and an edge in `hubble.ts`.
