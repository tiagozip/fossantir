# WorkflowReleaseService

The synchronous and async release routes tag the selected branch head in the workflow store after checking `expectedHead` and rejecting duplicate version tags. `GET /workflow/release/{workflowRid}/{version}` reads a saved release, and `PUT /workflow/release/latestVersion/{workflowRid}` returns the highest semantic version. Resource queries map workflow and released monitor identifiers to the latest release commit. External logic deployment identifiers are not yet indexed.
