#!/bin/bash
set -u
base=$1
corpus=$2
mkdir -p "$base/frontend"
for round in 1 2 3 4 5 6 7 8 9 10; do
  bun scripts/discover-all.ts "$corpus,$base/frontend" "$base/missing.json" server/shells har/shells-new | tee -a "$base/fetch.log"
  n=$(bun -e "console.log(JSON.parse(require('fs').readFileSync('$base/missing.json', 'utf8')).length)")
  [ "$n" = 0 ] && { echo "round $round: nothing missing, done" | tee -a "$base/fetch.log"; break; }
  bun scripts/fetch-all.ts "$base/frontend" "$base/missing.json"; echo "fetch exit $?" | tee -a "$base/fetch.log"
  bun -e "
const fs = require('fs');
const p = '$base/missing.json.skip';
const s = new Set(fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : []);
for (const x of JSON.parse(fs.readFileSync('$base/failed.json', 'utf8'))) s.add(x);
fs.writeFileSync(p, JSON.stringify([...s].sort()));"
done
echo "loop finished" | tee -a "$base/fetch.log"
