# object-monitoring

The Automate app (`objects-monitoring-app`) lives at `/workspace/object-monitoring`. It reads and writes monitors through [object-sentinel.ts](../../server/services/object-sentinel.ts) and [object-set-watcher.ts](../../server/services/object-set-watcher.ts).

The app's own screen loaded before, but the workspace chrome asked for four webpack chunks that are not in the corpus: 86613, 88525, 92582 (AIP Assist) and 96855 (`NotificationListener`). They are rebuilt with `node --max-old-space-size=10240 scripts/shell-chunks/build-chunks.cjs object-monitoring` into `patches/object-monitoring/`, using the hyperauto app as the donor family, and mapped in `server/lib/shell-chunks.ts`.

A fresh-database sweep of the bare route on 2026-11-27 showed the Automate overview with no chunk 404s, no console errors and no stub calls. The page displays the create-automation action, overview statistics, recent files and recently triggered events. `server/test/object-monitoring-chunks.test.ts` checks that the missing hashes resolve to registered executable modules; the browser verification also opened the Notifications and AIP Assist panels.

This proves the empty overview renders, not that every Automate operation is complete. A monitor created through `POST /object-sentinel/api/registry/v0/monitors` remains absent from the overview count: the overview's `SearchMonitorsQuery` searches Compass `OBJECT_SET_MONITOR` resources, but the REST writer currently persists only the monitor record, not a Compass resource. A deep link to `/workspace/object-monitoring/automations` also requests absent chunks `f2f813e7…` and `82f9ba00…`; only the bare overview is covered.
