#!/bin/bash
set -euo pipefail

backup=${1:?usage: scripts/restore.sh <backup-dir>}
pg_url=${FOSSANTIR_PG:?set FOSSANTIR_PG to the database to restore into}
data_dir=${FOSSANTIR_DATA_DIR:?set FOSSANTIR_DATA_DIR to the directory to restore files into}

(cd "$backup" && shasum -a 256 -c SHA256SUMS > /dev/null)

existing=$(psql "$pg_url" -Atc "select count(*) from information_schema.tables where table_schema = 'public'")
if [ "$existing" != "0" ] && [ "${FORCE:-0}" != "1" ]; then
  echo "target database already has $existing tables, rerun with FORCE=1 to replace them" >&2
  exit 1
fi

pg_restore --clean --if-exists --no-owner --exit-on-error --dbname="$pg_url" "$backup/db.dump"
mkdir -p "$data_dir"
tar -xzf "$backup/data.tar.gz" -C "$data_dir"
echo "restored $backup"
