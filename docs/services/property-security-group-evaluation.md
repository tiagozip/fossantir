# property security group evaluation

`POST /ontology-metadata/api/psg-evaluation/eval` and `/evalV2` evaluate the client-supplied `objectInstances` and `psgConfiguration`, returning one `psgEvaluationResults` array per instance. The same operations are exposed under `/ai-fde/api`. The authoring client constructs groups with `id`, `properties`, and `security` and supplies property values as `viewable` / `propertyValueUsableInGps` unions. No captured body is available.

Mandatory markings are checked against the existing row-policy user facts. Granular boolean conditions, comparisons, property markings and constant markings are evaluated per instance, using the existing row-policy comparison engine. Unknown conditions and unavailable property values produce `indeterminate`; unmet mandatory or granular policies produce the respective failure union. This is a policy preview, not an enforcement path: object-type and backing-resource permission checks, classification hierarchies and assumed-marking semantics are not yet modeled. Unknown condition kinds must not be treated as grants.

`server/test/property-security-group-evaluation.test.ts` calls both full endpoint paths under both prefixes, covering different users' facts, per-object comparisons, marking failures and missing values. Traced calls show input-dependent results.
