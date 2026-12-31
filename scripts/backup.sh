#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."

out_root=${1:?usage: scripts/backup.sh <output-dir>}
pg_url=${FOSSANTIR_PG:-postgres://fossantir:fossantir@127.0.0.1:5433/fossantir}
data_dir=${FOSSANTIR_DATA_DIR:-server/data}
stamp=$(date -u +%Y%m%dT%H%M%SZ)
dest="$out_root/fossantir-$stamp"

mkdir -p "$dest"
pg_dump --format=custom --no-owner --file="$dest/db.dump" "$pg_url"
if [ -d "$data_dir" ]; then
  tar -czf "$dest/data.tar.gz" -C "$data_dir" .
else
  tar -czf "$dest/data.tar.gz" -T /dev/null
fi

(cd "$dest" && shasum -a 256 db.dump data.tar.gz > SHA256SUMS)
pg_restore --list "$dest/db.dump" > /dev/null
echo "$dest"
