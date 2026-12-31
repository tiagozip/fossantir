# Beyond Foundry: original apps from pltcorp's defense products

pltcorp sells two products next to Foundry and AIP that carry analyst apps Foundry does not ship. one is an investigation platform for intelligence and police users. the other is a targeting system built for the US Department of Defense. this note describes what those apps do, using public sources only, and proposes original fossantir apps that do the same job. it copies no screen names, branding or visual design. every claim below cites a public source. where sources disagree, or only third parties describe a feature, the note says so.

## What the public record says

- a leaked product description says the investigation platform's core workspace had four parts: a map for geospatial analysis, a graph for link analysis, a browser for unstructured documents and an explorer for filtering very large record sets. https://s3.documentcloud.org/documents/810526/1035-palantir-product-description-gotham.pdf
- a later release added modules for knowledge management through living dossiers, geospatial collaboration, high-scale table triage and an AI assistant. https://ctovision.com/the-titan-release-of-palantir-gotham/
- records become objects with properties and links, and access control applies per object and per property. https://aporb.github.io/federal-ds-handbook-site/platforms/palantir.html and https://nsarchive.gwu.edu/sites/default/files/documents/3891748/Palantir-The-Palantir-Platform-The-Platform-for.pdf
- a police user manual from around 2016, published by journalists, shows search, link charts, maps and object histories used in case work. https://creators.vice.com/en/article/9kx4z8/revealed-this-is-palantirs-top-secret-user-manual-for-cops and https://www.prisonlegalnews.org/news/publications/palantir-secret-user-manual-police-officers/ and https://assets.documentcloud.org/documents/6204567/PALANTIR-Guide.pdf
- third-party reviews say investigators attach analysis and tasks to a case timeline and combine link charts, timelines and maps. https://aidoos.com/products/palantir-gotham/ and https://zipdo.co/best/online-investigation-software/
- pltcorp's own Foundry docs say an enrollment with both products can create ontology objects from shapes drawn on the collaboration map, so that map writes back into the shared object model. https://palantir.com/docs/foundry/object-link-types/create-ontology-objects-from-gaia/
- the targeting system fuses all-source data across classification levels into one view, and an NGA director said it cut one targeting cell's workflow from hours to minutes. https://breakingdefense.com/2025/05/ai-unchained-ngas-maven-tool-significantly-decreasing-time-to-targeting-agency-chief-says/
- CSIS describes the split between NGA computer vision work and the CDAO-funded software, and the system's place in the targeting chain. https://www.csis.org/analysis/what-maven-smart-system-and-what-does-it-do
- NGA describes models that detect, identify, characterize and attribute objects in imagery and video. https://www.nga.mil/news/GEOINT_Artificial_Intelligence_.html
- reporting on CENTCOM use says 179 live feeds from land, sea, air, space and cyber flow into the system. https://www.sandboxx.us/news/maven/ and https://defenseone.com/technology/2025/05/ai-helping-pentagon-go-finding-targets-predicting-threats/405279
- MeriTalk reports a contract ceiling of $1.3 billion through 2029. https://www.meritalk.com/articles/nga-expands-maven-ai-system-in-year-of-ai-whitworth-says/
- pltcorp holds patents on link analysis, timelines, entity resolution and map collaboration, listed at https://patents.justia.com/assignee/palantir-technologies-inc. i did not read individual patents for this note.

i found no current official pltcorp page that documents the dossier module, so its description rests on the CTOvision article alone. the targeting chain step names differ between CSIS, Sandboxx and Wikipedia, so app 7 below uses a generic staged workflow.

## How these apps would be built on fossantir

each app below is a hosted custom app as described in `docs/guides/custom-apps.md`: a folder of static files uploaded as a Developer Console application version and served at `/apps/<slug>/`. a page served there runs with the signed-in user's session, so it calls `/api/v2/ontologies/...` same-origin with plain `fetch` and needs no token handling. an app that wants typed objects can use `@osdk/client` or a generated SDK instead, following `docs/guides/osdk.md`. the ontology calls the apps rely on are the v2 objects, links, object sets, aggregate, actions, queries and time series endpoints in `docs/services/ontology-v2-*.md`. the object types named below, such as `Canvas`, `Case` or `Alert`, are new ontology v2 object types each app would define with matching create and modify actions. a background job, such as an alert evaluator, runs as a script with an OAuth2 client credentials token.

## Ranked apps

the rank weighs analyst value against build cost on the existing v2 API. small cost means the API already covers it and it takes under a week. medium means it needs one new backend piece. large means it needs a new engine.

### 1. Link analysis canvas, value high, cost small

the user starts from one or more objects, expands their links one hop at a time, hides or pins nodes, groups nodes by type, finds the shortest path between two objects and saves the canvas to share.

it needs no new object types except one saved `Canvas` object holding node primary keys, positions, hidden links and a title.

`GET .../objects/{type}/{pk}/links/{link}` expands a node, object set `searchAround` expands a selection, and `aggregate` returns link counts before expanding so a hub node does not flood the canvas. path search runs breadth first in the client with a depth cap of four. saving calls an action that creates or modifies the `Canvas` object. cytoscape.js can draw the graph.

### 2. Case file with live summary, value high, cost small

the user opens a case and adds objects, documents and text sections. the file shows current property values of embedded objects instead of a frozen copy. several analysts edit and comment, and the case has an owner and a status.

the data model is `Case` (title, status, owner, marking), `CaseSection` (ordered rich text with embedded object references), a `case_member` link to any object type and `CaseComment`.

actions create and edit sections. embedded references render through `GET .../objects/{type}/{pk}` at view time, which keeps the file live. markings on `Case` go through the existing row level policy evaluation, so a reader only sees sections they are cleared for.

### 3. Event timeline, value high, cost small

the user sees every dated property and every event object linked to a case or canvas on one zoomable time axis. brushing a time window filters the canvas and the map to it. users can add manual events.

any object type with a timestamp property is an event source. a small `TimelineConfig` maps an object type to its start and end property, and manual events are an `Event` object type.

object set `search` with a range filter fetches events, `aggregate` with a date histogram draws the overview strip, and the existing time series endpoints draw numeric series under the axis. the canvas, timeline and map share one time window.

### 4. Collaborative operations map, value high, cost medium

the user plots objects that have geo properties, draws shapes and points, turns a drawn point into a new object, filters by time window and sees other analysts' edits live.

the data model is `MapLayer` (object set definition plus style), `Annotation` (geometry, label, author) and any object type with a geopoint or geoshape property.

object set `search` with bounding box and polygon filters returns features. drawing a shape calls an action that creates an `Annotation` or a typed object, which matches the public description of the create-from-map flow. live updates need the websockets work under General, which is why the cost is medium. MapLibre with an open basemap can render it without the map rendering service.

### 5. Watch rules and alert inbox, value high, cost medium

the user saves a query such as "any vessel linked to this company enters this polygon" or "a new record matches this person", gets an alert when it starts matching, and moves alerts into a case.

the data model is `WatchRule` (object set definition, condition, owner, severity), `Alert` (rule, matched object, time, state of new, acknowledged or closed) and a link from `Alert` to `Case`.

fossantir already has object monitors and time series monitors. the app needs a rule editor that writes monitor definitions, a monitor effect that creates `Alert` objects through an action, and an inbox over `Alert`. webhook delivery reuses the existing webhooks.

### 6. Entity resolution review, value high, cost large

the user reviews suggested duplicate pairs, such as two person records with similar names and the same birth date, merges or rejects them, and can undo a merge.

the data model is `MatchCandidate` (two object references, score, matched features), `ResolvedEntity` linked to its source records, and a merge history.

the build engine generates candidates over the source datasets by blocking on normalized keys and scoring string similarity. review is an action on `MatchCandidate`. the large part is making links and searches follow the resolved entity instead of the raw records.

### 7. Staged review board, value medium, cost medium

the user moves a nominated item through fixed stages, each needing a named approver, with evidence attached and a full audit trail. outside defense the same flow fits fraud cases, inspections or permits.

the data model is `Nomination` (subject object, stage, priority, deadline) and `StageDecision` (approver, decision, rationale, time).

action submission criteria already enforce who may move an item, the approvals service can carry the approver step, and the hash chained audit export gives the trail. this app should stay a generic review workflow. it should not automate any use of force.

### 8. Imagery detection review, value medium, cost large

the user sees model detections drawn on images or video frames, confirms or rejects each, and confirmed detections become objects on the map.

the data model is `MediaItem` and `Detection` (box, class, confidence, model, frame time, review state).

media sets and ML batch inference exist in part. the review UI is small, but running vision models fast enough needs the compute work under ML.

### 9. High-volume triage table, value medium, cost small

the user scrolls millions of rows from a search, tags and assigns rows in bulk and sends selections to a case or canvas. object set `search` with paging and `applyBatch` for bulk tags cover it. Object Explorer already does much of this, so it ranks low.

### 10. Case assistant, value medium, cost medium

the user asks questions about the open case in plain language and gets answers that cite objects. the AIP agent tool calling loop with tools bound to the v2 object and link endpoints, scoped to the case's object set, covers it.

## Build order

apps 1, 2 and 3 share one saved state model and one time window, so they should ship together as one investigation workspace. app 4 follows once websockets land. app 5 reuses monitors and needs no new engine.
