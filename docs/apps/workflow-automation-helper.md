# workflow-automation-helper

the "Recipes" workspace helper panel (`/workspace/workflow-automation-helper`, plugin `workspace.helper.recipes`, main chunk `d291e9b8…`). it is not an application route. open it inside a shell that lists the plugin, for example `/workspace/dataset/ri.foundry.main.dataset.flights/?ws-helper=%2Fworkspace%2Fworkflow-automation-helper`. Compass does not list it and logs "Attempted to open invalid helper", and `/workspace/data-integration/...` is served from the Compass shell, so it fails there too. backend: [recipes.md](../services/recipes.md).

## verified in the browser (headless chromium, dataset shell)

- the panel loads with no console errors and lists the recipes associated with the open resource.
- create wizard: dataset preview step, then email recipients, subject and message, then "Preview email" (rendered in an iframe), then the "When the dataset updates" schedule, then name, description and an expiry from the duration menu, then "Save recipe". the card appears with "Not yet run".
- the card's mute and unmute, Status > Pause (for all), Delete with its inline confirm, and "Run now" on a time-based recipe (the card goes to "Success" after reload).
- gear > Edit > Recipients: on a private recipe the client first asks to make it public (`makePublic`), then shows the recipient editor, and "Save changes" sends `edit`.
- gear > Edit > Configuration: the wizard reopens with the stored units. switching to "In-app notification", stepping through, picking an expiry and "Save changes" stores a `notification` unit with `title`, `bodyText`, `buttonLink` and `buttonText`. the client renames the recipe to the notification title.
- gear > Duplicate: the inline form suggests "<name> (copy)" and "Duplicate recipe" sends `create`. the copy shows "Not yet run".
- gear > Status > Extend...: the inline form offers a duration and "Save changes" sends `edit` with the new `expirationTime`.
- the card footer tooltip shows the last run time from `batch/runHistory`.
- committing a transaction on `flights` through `/foundry-catalog/api` ran both event-based recipes, and their notifications showed in `/workspace/notifications` under Recipes with title, body and a "View in Foundry" button.

## gaps

- "View all recipes" is a shipped client bug, not a missing shell: the rendered anchor has `target="_blank" rel="noreferrer"` but no `href`, so clicking it is a no-op and there is no server-side route to patch into use.
- with no resource open (bare contour-app), the client searches `associatedResources: [null]` and throws `Cannot read properties of undefined (reading 'match')` in its own rid parser. this is a client bug.
- "Run now" only appears for time-based schedules. that is client logic.
- run and change history have no view of their own in the panel. the full list is behind "View all recipes".
- object-set and ticket units were not opened. tickets need `featureFlags.FLOWS_ENABLED`.
