# Pipeline markings

`/pipelines-v2/markings/{pipelineRid}/settings` on Eddie and ai-fde stores `newSettings` in Postgres; reads return the current unmarking and reapproval flags. The propagation operation traverses the supplied snapshot's `input`, `left` and `right` transform edges to dataset resources and computes inherited markings using the shared resource marking store. Its result is keyed by target ID with `propagatedMarkings`, `resultingCbacMarkings` and `inputsForTargets`, as consumed by the bundle. Job-group and organization-specific propagation are not modeled. Snapshot edge and settings response shapes are inferred; no capture is available.

The AI FDE alias is tested for settings round trips and propagation from actual graph sources.
