# sample seed

the base store in `server/lib/store.ts` holds two datasets, `flights` and `airports`. `server/lib/seed-extra.ts` adds four more datasets under a new `Samples` folder. the seed is loaded automatically on a fresh start only when `FOSSANTIR_DEMO_DATA=1`. otherwise an admin can still load it with the endpoint below.

## endpoints

`server/services/seed.ts`, prefix `/fossantir/api/seed`.

- `POST /fossantir/api/seed/load` pushes the sample folder, datasets, branches, transactions, files and schemas into the store arrays. when the folder already exists it returns `alreadyLoaded: true` and adds nothing. response: `{ loaded, added: [datasetRid...], alreadyLoaded }`.
- `GET /fossantir/api/seed/status` returns `{ loaded, folder, datasets: [{ rid, name, description }] }`.

## what gets added

the folder `Samples` (`ri.compass.main.folder.samples`) is a child of `Demo Project` (`ri.compass.main.folder.proj-demo`), next to the existing `datasets` folder.

| dataset | rows | columns |
| --- | --- | --- |
| `customers` | 15 | customer_id, name, email, country, segment, signup_date |
| `products` | 12 | product_id, sku, name, category, unit_price |
| `orders` | 24 | order_id, customer_id, product_id, quantity, unit_price, ordered_at, status |
| `events` | 24 | event_id, customer_id, event_type, occurred_at, duration_ms, page |

each dataset follows the store conventions:

- rid `ri.foundry.main.dataset.<name>`, parent is the `Samples` folder
- branch `master` with rid `ri.foundry-catalog.main.branch.<name>-master`
- one committed snapshot transaction `ri.foundry-catalog.main.transaction.<name>-1`
- one file `data.csv` with the full csv content and its byte size
- one master schema, field types limited to INTEGER, DOUBLE and STRING

`orders.customer_id` and `orders.product_id` point at existing `customers` and `products` rows, and each `unit_price` matches the list price in `products`. `events` has anonymous rows with an empty `customer_id`, which the schema marks nullable.

## verified consumers

after a load, these calls see the new datasets:

- catalog: `GET /foundry-catalog/api/catalog/datasets?datasetRid=ri.foundry.main.dataset.orders` returns the dataset view.
- metadata: `POST /foundry-metadata/api/schemas/batch/schemas` with `[{"datasetRid":"ri.foundry.main.dataset.events","branchId":"master"}]` returns the schema.
- sql: `POST /foundry-sql-server/api/queries/query` with a join over two datasets, written with rids, returns grouped rows.

the sql server also resolves the sample datasets from bare and quoted table names, so both `SELECT count(*) FROM orders` and ``SELECT count(*) FROM `orders` `` return 24 rows and record `ri.foundry.main.dataset.orders` in `queryStructure.inputs`.
