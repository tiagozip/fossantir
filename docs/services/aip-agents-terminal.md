# AIP Agents terminal

`GET /terminal/sessions/{sessionRid}` reads an existing session; unknown IDs return 404 rather than creating a placeholder. The terminal continues and cancels using the same persisted session state and agent runtime as the sessions API. A streaming test uses a local fake provider, and a scripted tool-call test checks the saved step and model response.

`POST .../boards-resources` traverses selected stored nodes for resource RIDs and resolves them from the Compass store; nonexistent node ids have no resources. `GET .../handoff/{handoffId}` reads the saved node and its tool outputs; `.../structured-outputs` returns the saved tool output strings and unknown handoffs return 404. These response envelopes are inferred locally; there is no captured body for these routes.

`GET /terminal/supported-models` loads the configured model provider catalog from PostgreSQL; `PUT /terminal/supported-models-v2` also filters it by optional `modelRids`. Tests add a model provider, verify the returned list and filter, and remove the provider afterwards.
