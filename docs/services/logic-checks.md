# logic checks

`POST /eddie/api/logic/checks/check` validates graph transform definitions and references before using the existing logic runtime. Unknown transforms now produce tagged check errors rather than successful placeholder contracts. Successful contracts still use the legacy string-output inference, so full typed block inference remains outstanding.

`POST /eddie/api/logic/checks/check-publishable` checks each function graph and its return-transform reference. Invalid functions return the bundle's `notPublishable` envelope with `checkResult`, `ontologyBindingErrors`, `argumentErrors`, `outputErrors` and `configErrors`. Definition-only legacy requests remain accepted. Ontology binding and configuration checks remain incomplete.

Both take `function`/`functions` as in the client bridge invocations; no matching captured responses exist. `server/test/eddie-logic-checks-ops.test.ts` verifies valid/unknown transforms and repaired publishability. Traces mark both operations as compute.
