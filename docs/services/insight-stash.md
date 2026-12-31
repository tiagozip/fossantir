# InsightStashService

The Hubble client saves analysis steps, layout configuration, object type RIDs and a temporary object set RID with `POST /hubble-server/api/insight/stash/save`. The service persists each analysis separately in Postgres and returns an opaque `locator`.

`POST /insight/stash/load` resolves that locator to the saved analysis and the fields the client consumes: `objectSetRid`, `objectTypeRids`, `isCreator` and `isPublic`. New stashes are private. Their creator can publish or unpublish them with `POST /insight/stash/update-visibility` using `{locator, isPublic}`. Unauthorized loads or visibility changes return 403 with `Insight:WorkbookStashPermissionDenied`. Publication shares the stash record, not permissions on the referenced object set.
