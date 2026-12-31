# Workbook template groups

The three TemplateGroupService writes are supported under `/vector/api/workbooks/{workbookRid}/branches/{branch}/templateGroup` and the inventory's `/ai-fde/api` alias. Groups live in the existing PostgreSQL-backed workbook state, scoped to their branch, and reference real logic/display/data nodes.

Create accepts `templateRid`, `templateVersion`, `displayName`, `paramMap`, `workbookParamMap`, `addedNodes` (template-node key to node request), `updatedNodes` (key to request with `logicNodeId`) and `anchorNodes`. Update accepts the same metadata with node changes nested under `nodes`, including `deletedNodes` and `orphanedNodes`. Responses contain `templateGroup`, `addedNodes`, and `updatedNodes`. Delete accepts `{deletedNodes}`; those owned nodes are removed, while unlisted nodes remain in the workbook. Batch get reads saved groups and optionally filters by `templateGroupIds`.

The update and delete test calls use full relative operation paths so the endpoint coverage scanner detects them. Both writes were reverified with successful PostgreSQL traces in the r13 sweep, including persisted updates and retained unlisted nodes after deletion.

These fields and response envelopes come from the client call sites in `0fe9dd38...js`; no corresponding capture exists. Node execution uses the existing workbook engine; creating a group does not execute it. Template parameter maps are preserved as supplied, not expanded into code during group creation.
