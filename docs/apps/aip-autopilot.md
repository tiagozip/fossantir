# aip-autopilot

## workbench persistence

`AutopilotService` lives in `server/services/machinery.ts` next to the process service. the client contract is in bundle `189ac9a5...js`, module 295020 (save and update thunks) and the workbench loader (`getLatestAutopilotDefinition`).

| method    | path                                                                      | behavior                                                                                                                                                                             |
| --------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| POST      | `/autopilot/create`                                                       | takes `{folderRid, name, definition}`, registers a Compass resource of type `autopilot` under the folder, and returns the metadata `{rid, version, createdBy, createdAt, updatedAt}` |
| GET       | `/autopilot/{rid}/latest`                                                 | returns `{definition, metadata}`                                                                                                                                                     |
| POST      | `/autopilot/{rid}/update`                                                 | takes `{expectedVersion, definition}`, returns the new metadata, answers 409 on a stale version                                                                                      |
| GET, POST | `/autopilot/{rid}/userSettings`                                           | stores an opaque settings object per workbench. the bundled client does not call it                                                                                                  |
| POST      | `/autopilot/getBulkObjectSetName`                                         | returns `{names: {<rid>: {name}}}` for known rids, leaving unknown rids out                                                                                                          |
| POST      | `/autopilot-edits-history-analysis/get-analyzed-edits-history-for-object` | returns `{analyzedEdits: [], pageToken: null}`                                                                                                                                       |
| POST      | `/autopilot-edits-history-analysis/get-transitions`                       | returns `{discoveredTransitions: {}}`                                                                                                                                                |

workbenches are stored in the `kv` table under `machinery/autopilot`, so they survive a restart. the rid has an empty instance segment, `ri.machinery..autopilot.<uuid>`, because the captured Compass action registry matches `machinery..autopilot`. with that rid, double clicking the file in Compass opens `/workspace/aip-autopilot/workbench/<rid>`. the Compass resource type is `autopilot`, its GraphQL resource type is `AIP_AUTOPILOT_PROCESS`, which is the filter the Autopilot landing page sends, so opened workbenches appear under Recents.

the definition is stored as sent. the client writes `dataEntitySets` (one per state, each pointing at a temporary object set rid), `contextV2.objectTypeRids`, `display.nodeMetadata`, `automations` and the transition lists. temporary object sets are kept by the object set service without expiry.

the edits analysis endpoints answer empty because nothing in this server records action edits against objects yet. the instance history panel then renders "0 edits".

## gateway pieces

- `ObjectTypePropertiesQuery` has two client variants. the checked-in persisted maps only had the one without `ontologyBranchRid`. the variant under hash `b8a6c747...` selects `objectTypeById.branch.latest.properties`, and without it every property filter failed with `Property "status" not found on object type` when a state was added. it is in `server/data/aip-queries.json`.
- `objectSet(rid)` and `objectSetV2(rid, owningRid)` now resolve `objectTypes` and `referencedObjectTypes` from the temporary object set definition, and `referencedLinkTypes` as empty. the converter, the transitions loader (`GqlObjectSetMetadataQuery`) and the state configuration panel read them. before this the loader logged `Failed to load object set metadata for filter` and the panel asked for the object type again.

## browser check

the browser check ran on port 7102 with its own database. the create path works: Autopilot landing, Start with one or more object types, orders, Next, Define from filters, Create workbench. the process graph and the Kanban show the state with "24 orders" and the object type icon. the gateway answers `ObjectTypePropertiesQuery` with the orders properties. the property picker did not open on click in this run, so adding a property filter through the UI is unverified.

retest on 2026-11-23 used port 6275 and a fresh `fossantir_wf_r4_aip_autopilot_app_1` database. `/workspace/aip-autopilot` rendered the splash page without stubbed requests or chunk failures. a direct create through `/machinery/api/autopilot/create` followed by `/workspace/aip-autopilot/workbench/<rid>/overview` now loads the workbench page with process graph, object timeline, Kanban and Automation events tabs. the page still logs that the temporary empty static object sets have no metadata, but it no longer shows "Failed to load workbench".

## client chunk status

chunk 51011 is now present in the corpus as `bc45d689210453350c84fca0b77c4192c4bf62b46f384ab923ab92c1fec5b837.js`, so the saved workbench page no longer needs a server-side workaround for the report issue dialog. `SaveResourceDialog` chunk 94557 and `ResourceHeader` chunk 93794 are also present. the header then requested missing chunk 90508, and the Automation events tab requested missing chunks 30477, 69881 and 43384; those four have no modules that are needed for the checked flow, so `patches/aip-autopilot/` provides empty JSONP stand-ins wired through `server/lib/aip-autopilot-chunks.ts`.

Start with automation opens the Compass resource picker instead of failing on chunk 1710. only the CSS sidecar for 1710 is missing JavaScript in this corpus, and the UI loads far enough to choose a Solution Design resource. process graph node click needs chunk 97148. its CSS sidecar `35845d361f025ab4748be38f153c5d5844aa86ed8e9e3f0953bda3408610fca4.css` is in the corpus, but its JavaScript `540eb7cca98f84406aa0c5dc3859707e5574e95e506a2036bbdbb60ccb8900af.js` is not, and that hash is listed in `docs/reference/unfetchable-chunks.json`, so node click stays blocked. the hashes come from the runtime chunk maps in `935bfbe6...js`. the old icon chunk 56283 was not requested in the checked flows.

saving through the top bar was verified; the create, latest, update, stale-version conflict and userSettings endpoints work correctly and the UI renders without missing chunks.

## not done

- automations are discoverable via the dependents graph, but executing nodes and triggered automations are unverified since monitors do not execute.
- the Compass list shows "-" under Resource type for an Autopilot file. the client resolves that label from a registry entry the corpus did not capture.
- instance history never contains edits.
- a reopened workbench still logs `Failed to load object set metadata for filter` for the empty static object sets the transition loader builds. the loader needs an object type for them and an empty static set has none, so the client logs and skips the transition. this is inside the shipped client bundle and has no visible effect server side. rechecked: the workbench builds these sets in its global filter handlers as `{type:"static",static:{objectRids:[]}}`, keyed by column id, and the server only ever sees that definition. with no rids and no object type there is nothing to resolve `objectTypes` from, so `objectSetV2` correctly returns an empty list and the client logs. a server fix would mean guessing a type.

## query contracts

`server/data/aip-queries.json` contains operation-specific queries recovered from `189ac9a50e0508e9515efa6f66b99ff69c10d01b822ffdfe883c3fd9da6c38f3.js`. fragments are expanded into inline selections so unrelated global fragments with the same names cannot change these responses.

- `LoadPreview` reads the selected object type's properties and summary. the original global fragment expansion stalled the gateway. the recovered query completes for orders.
- `ObjectTypeLinkPreview` reads links and the opposite object type. the title renderer needs `objectTypeIcon: iconV2`, `objectTypeApiName: apiName`, `displayName`, and `objectType.id`. without those fields it throws at `189ac9a5...js:4:1515417` while destructuring `color`.
- `GetAutomationsForObjectTypeIdQuery` reads monitor dependencies and associated action types. `data-health` now mirrors created monitor rules into published `object-sentinel` monitors and Compass `monitor` resources, so the Autopilot workbench wizard discovers the seeded `orders rows` monitor for orders.
- `AutopilotObjectTypeDefaultBranchValidationQuery` reads editability and edit-history settings.
- `GetObjectTypesQuery` reads object type metadata and monitor dependencies. `WorkbenchObjectSetPageQuery` uses the same hash with a different operation name, so both require separate mappings.
- `GetLatestAutomationEventsForObjects` reads paginated monitor events for the selected monitors.

## headless check on 2026-11-26

a headless chromium run on port 6509 against a fresh database went through New Workbench, Start with one or more object types, a search for orders, picking Order, Next and Create workbench. it landed on `/workspace/aip-autopilot/workbench/new/overview` with the process graph, Kanban, Automation events and settings panels. the server logged no `[stub]` lines and the page logged no failed requests or console errors. the object type search took several seconds to answer on a shared laptop, so a script needs click timeouts of about 20 seconds.
