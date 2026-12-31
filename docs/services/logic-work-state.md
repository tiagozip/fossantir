# Logic work state

The `/ai-fde/api/logic-work-state/{logicRid}/{sandboxId}` alias uses the existing Eddie work-state handlers and Postgres-backed draft store. GET returns the stored draft and state version (or null), and DELETE removes that draft without affecting other sandboxes. POST saves the supplied `logicWorkState` and returns a new `stateVersion`; PUT remains supported for compatibility. The test writes via POST and reads back the exact draft and version, then checks that deletion leaves the other sandbox intact.
