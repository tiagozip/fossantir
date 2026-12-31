# investigations

Investigations is our own hosted app for link analysis. It is not a port of a pltcorp screen. The source is plain html, js and css in `examples/apps/investigations`, with no build step, and it talks only to the public Ontology API v2 and the hosted app state store.

![Investigations with a saved case open](../assets/investigations.jpg)

## Deploy

```sh
FOSSANTIR_URL=http://localhost:5173 FOSSANTIR_USERNAME=admin FOSSANTIR_PASSWORD=... \
  bun scripts/apps/deploy-hosted.ts examples/apps/investigations
```

`FOSSANTIR_TOKEN` can replace the username and password. The app is then served at `/fossantir/apps/investigations/`, behind the normal login. The hosting service is described in [hosted-apps.md](../services/hosted-apps.md).

## What it does

- Search runs `POST /api/v2/ontologies/fossantir/objects/{type}/search` with a `containsAnyTerm` filter for every object type in parallel, six hits per type. An empty search lists the first objects of each type.
- The dossier shows the object's properties, its linked objects grouped by link type, a timeline and a notes field. The timeline collects every property whose value looks like an ISO date, on the object and on every linked object, sorted by date.
- The graph is an svg with a small force layout written in the app. "Add to graph" adds the entity and follows all of its outgoing links. Double clicking a node, "Expand selected" or pressing `e` on a focused node follows that node's links. Nodes can be dragged, and a click opens the dossier.
- "Save investigation" writes the name, the entities with their positions, the edges and the notes to `PUT /fossantir/apps/api/investigations/state/{id}`. Saved investigations are listed from `GET /fossantir/apps/api/investigations/state` and restore the graph and notes.

## Demo data

The seed now has three small datasets that become object types: `inv_organizations` (5 rows), `inv_people` (8 rows) and `inv_events` (12 rows). Three one-to-many link types connect them: organization `members`, person `events` and organization `events`. The people and events are invented. The seed only runs on an empty database, so an older database will not have them.

## Verified

`server/test/hosted-apps.test.ts` covers deploy, serving, state and the demo links. On 2026-11-26 a browser run on port 6403 searched "Corvane", opened the dossier, added it to the graph (5 linked entities), expanded Lena Markovic by double click (8 nodes), saved "Corvane payments" with a note, reloaded and restored it with the note intact. The screenshot above is from that run.

## Gaps

- The search runs one request per object type, which is slow with many types. There is no cross-type search endpoint.
- Saved investigations are shared by everyone who can open the app. There is no per-user scope or permission on the state keys.

On 2026-11-26 a second headless run on port 7177 searched "Corvane" (1 hit, typed as Organization), opened the dossier with its 2 members and 3 events, added it to the graph, saved "r10 check", reloaded and restored the same graph with no page errors.
