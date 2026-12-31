# Container governance

The artifacts API persists containerized application settings for the local enrollment. Administrators can toggle the feature and choose its scan staleness policy. Status reports the effective enrollment settings for an accessible Compass resource. Tests dispatch all three Conjure routes, verify that the enrollment settings are read from the PostgreSQL `kv` row, that resource status follows them when the feature is enabled and when it is disabled again, and that invalid policy changes leave them untouched. Traces show `pg` for each route. The settings API records policy only; it does not scan images or enforce scan policy at deployment time. The status shape is inferred because there is no captured response.

Writes reject other enrollment RIDs without changing the local settings.
