# Fusion objects

`POST /ai-fde/api/objects/{documentRid}/sources/update` and `POST /ai-fde/api/objects/{documentRid}/sources/force-update` refresh the object-backed formulas of a Fusion document. Both paths enforce write access, run Fusion's existing `versionInc_V2` operation across expression cells, append a persisted document revision, and update formula result versions. Formula-free documents need no refresh. The ordinary route suppresses another refresh for 30 seconds; the force route always invalidates formulas. The throttle timestamp is persisted with the document. Updated result versions cause the existing evaluator to serve fresh results.

The operations have no request or response body in the shipped `FusionObjectsService` client. A missing document returns the document-specific Fusion not-found error.
