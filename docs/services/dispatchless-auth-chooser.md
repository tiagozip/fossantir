# dispatchless-auth-chooser

`DispatchlessAuthChooserService` runs under `/ai-fde/api/artifact-auth-chooser` (`server/services/dispatchless-auth-chooser.ts`).

- `GET /artifact-auth-chooser/available-data-sets-and-markings`: returns readable datasets from the Compass resource store along with their inherited markings and the markings held by the calling user from `multipass-markings`.
- `GET /artifact-auth-chooser/load-presets`: reads presets from the `appconfig-enterprise-auth-presets-config` application configuration store.
- `PUT /artifact-auth-chooser/load-authorization-selection`: loads `{ authorizationSelection: { dataSetRids, markingIds } }` from the persisted artifact record after verifying mandatory and discretionary read access.
- `PUT /artifact-auth-chooser/evaluate-authorization` and `/evaluate-artifact-authorization`: check read access to every selected dataset, merge dataset markings with selected markings, and verify that the caller holds all required markings.
- `PUT /artifact-auth-chooser/is-artifact-security-change-allowed`: verifies that the target selection is authorized, the caller has edit permission on the artifact, and the change does not drop existing artifact markings.
