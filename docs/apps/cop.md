# Common operating picture example app

`examples/apps/cop` is a hosted custom app that puts an operations map, an alerts inbox and tasking on one screen. it is plain HTML, CSS and a module script with no build step, and it talks only to the public ontology API under `/api/v2/ontologies/fossantir`, the same way `examples/apps/flight-ops` does. deploy it with:

```
FOSSANTIR_TOKEN=<token> bun scripts/apps/deploy.ts examples/apps/cop --name "COP" --slug cop --version 1.0.0 --url http://localhost:5173
```

then open `/apps/cop/` while signed in.

## Data it reads

the app pages through three seeded object types with `POST /objects/<type>/search` and `pageSize: 500`:

- `tracked_assets` (200 seeded rows): `asset_id`, `name`, `kind`, `status`, `airport`, `lat`, `lon`.
- `areas_of_interest` (10 rows): `area_id`, `name`, `status`, `airport`, `lat`, `lon`, `radius_km`.
- `airports` (labels on the map): `code`, `lat`, `lon`.

## Screen

- the map is an inline SVG with an equirectangular projection fitted to the data. areas of interest are circles scaled from `radius_km`, assets are dots coloured by status, and airports are labelled squares. it needs no tile server.
- the alerts inbox lists every area and asset whose `status` is `Alert`. clicking one highlights it on the map and lists the five nearest `Operational` assets by great-circle distance.
- "Acknowledge" sets the alert's status to `Monitoring` with `modify-<type>`.
- "Dispatch" runs `modify-tracked_assets` to set the asset to `Tasked` and move it to the alert's position and airport, then sets the alert to `Monitoring`.
- open tasks are the assets with status `Tasked`. a task's target is the `Monitoring` object at the same coordinates. "Complete" sets the asset back to `Operational` and the target to `Operational`.

the seeded ontology has no alert or task object types, so alerts and tasks are encoded in the `status`, `lat` and `lon` properties of existing objects. every change goes through actions, so it persists. each open picture polls the ontology every three seconds and skips refresh while its own action is in progress; another viewer's changes then appear without a reload. this is polling rather than a push subscription.

## Verified

on 2026-11-26 a headless Chromium run against a fresh database signed in, opened `/apps/cop/`, dispatched the nearest asset to the first alert, completed the task, acknowledged a second alert and reloaded. the counts it printed are in `docs/todo.md` history for this branch and in the commit that added the app.
