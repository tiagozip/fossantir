# getting started

you need Git, Bun 1.4.0 or newer (older releases cannot read `bun.lock`, see [development.md](development.md#bun-version)), uv, Python 3, curl, and jq. run the commands below in a terminal. no Foundry account or connection is needed; the client bundles are in the repository.

## clone and unpack

```sh
git clone https://github.com/tiagozip/fossantir.git
cd fossantir
bun scripts/unpack-duckdb.ts
```

the unpacker downloads the shards listed in `dist/manifest.json` from the `bundles-2026-11-21` GitHub release into `dist/`, using `gh release download` because the repo is private, so run `gh auth login` first. it then reads `dist/foundry-bundles-*.duckdb`, decompresses each asset, checks its SHA-256 hash, and writes it to `bundles/frontend/`. it prints progress after each shard and finishes with counts of written, already present, and bad-hash assets. expect `0 bad-hash`. rerunning skips assets whose hashes already appear in the output filenames.

if it prints `no dist/foundry-bundles-*.duckdb found`, check that you are in the repository root and that `dist/manifest.json` exists. do not fetch replacement assets from Foundry. keep the unpacked files out of commits.

## run the server

the server keeps its metadata in postgres, so start the container first. it listens on `127.0.0.1:5433`, and the server migrates and seeds it on first start. [data-layer.md](../data/data-layer.md) has the details.

```sh
docker compose up -d --wait postgres
bun run server/index.ts
```

leave that terminal running and open [http://localhost:5173/workspace/compass](http://localhost:5173/workspace/compass). the startup log reports the loaded services, bundle count, and available shells. the seed folder tree contains Home, Demo Project, and a `datasets` folder with `flights` and `airports`.

to use another port, start with `PORT=5174 bun run server/index.ts` and change the browser URL and the `base` variable below to match.

the backend is still being implemented. `[stub] METHOD /path` means no service or captured response handled that request, so the server returned `{}`. a screen can render its controls while some operations remain unfinished.

## create a dataset

open a second terminal. these examples use the fossantir data API to create and fill a dataset. keep using this terminal so the shell variables remain available.

```sh
base=http://localhost:5173
dataset_rid=$(curl --fail-with-body -sS "$base/fossantir/api/data/datasets" \
	-H 'content-type: application/json' \
	-d '{"name":"sales"}' | jq -er '.rid')
printf '%s\n' "$dataset_rid"
```

the response has HTTP status `201` and includes `rid`, `name`, `parentRid`, `rowCount`, `createdAt`, and `schema`. the command saves the RID for the upload and query. if creation fails, resolve the error before continuing.

the default parent is `ri.compass.main.folder.datasets`, under Home, Demo Project. pass `folderRid` alongside `name` to use another existing folder or project. creating the same name in the same parent returns `409`; choose another name or retrieve the existing RID with:

```sh
curl --fail-with-body -sS "$base/fossantir/api/data/datasets" | jq .
```

this list includes datasets created through this API, not the seed datasets.

## upload CSV

send CSV as the raw request body, with column names on the first line. this sample uploads two rows without creating a local file:

```sh
curl --fail-with-body -sS "$base/fossantir/api/data/datasets/$dataset_rid/rows" \
	-H 'content-type: text/csv' \
	--data-binary @- <<'CSV'
region,units,price
EMEA,10,9.99
APAC,5,12.50
CSV
```

to upload your own file instead, replace the sample command with:

```sh
curl --fail-with-body -sS "$base/fossantir/api/data/datasets/$dataset_rid/rows" \
	-H 'content-type: text/csv' \
	--data-binary @/path/to/your.csv
```

replace `/path/to/your.csv` with your file path. each request can contain at most 20 MiB. uploads append rows, so repeating an upload duplicates those rows. new columns are added and existing rows receive empty values for them. the server infers integer, double, or string columns and returns `rowCount`, `appended`, and `schema`.

inspect the dataset after uploading:

```sh
curl --fail-with-body -sS "$base/fossantir/api/data/datasets/$dataset_rid" | jq .
```

refresh Compass and browse Home, Demo Project, then `datasets` to look for `sales`.

## query with SQL

the SQL handler reads the uploaded CSV and schema. use the dataset RID inside backticks as the table identifier. jq builds the JSON body without shell backtick expansion:

```sh
jq -n --arg rid "$dataset_rid" '{query: ("SELECT * FROM `" + $rid + "` LIMIT 10")}' |
	curl --fail-with-body -sS "$base/foundry-sql-server/api/queries/query" \
		-H 'content-type: application/json' \
		--data-binary @- |
	jq '{status, columns, rows, rowCount}'
```

for the sample CSV, expect `status` to be `SUCCEEDED`, `rowCount` to be `2`, and `rows` to contain `["EMEA", 10, 9.99]` and `["APAC", 5, 12.5]`. the current executor loads the CSV into a temporary in-memory SQLite table per query; it does not implement all Foundry SQL behavior.

## data lifetime

the data API writes datasets, schemas and transactions through the store to postgres, and the CSV files to the data directory (`FOSSANTIR_DATA_DIR`, default `server/data`). uploads survive a server restart as long as the same database and data directory are used. see [data-layer.md](../data/data-layer.md). `docker compose down -v` or dropping the database removes them.

see [the data API notes](../data/fossantir-data.md) for JSON uploads and endpoint details, or [the porting guide](porting-guide.md) to implement a missing service.
