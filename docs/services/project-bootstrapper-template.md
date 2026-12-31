# ProjectBootstrapperTemplateService

The bundle calls `projectBootstrapperApi`, which is unresolved in the endpoint inventory. The service handles `/project-bootstrapper/api` and the inventory's `/ai-fde/api` aliases with more-specific template prefixes to avoid the AI FDE catch-all.

GET `/templates/{templateRid}` reads the template from PostgreSQL kv. The local blank project template is registered lazily under `ri.compass.main.project-template.blank`, the same id supported by Compass project creation. It declares `project_name` and a `createProject` root task. POST `/templates/namespaces` lists persisted home/namespace resources, optionally intersecting `{namespaceRids}` or a bare list. Namespace response shape is inferred; no capture is present.

POST `/templates/{templateRid}/execute` and `/v2/templates/{templateRid}/execute` resolve `<argument>` placeholders from the client's `{arguments: {project_name: {type: "baseValue", baseValue: {type: "string", string: "name"}}}}` body. Both create a real project through the shared Compass resource store and await its PostgreSQL flush. `namespaceRid` selects the parent, defaulting to home. They reject missing arguments, unknown templates, unsupported task graphs, invalid names and sibling name conflicts, and check parent write permission. The returned `{resultTree: {type: "createdResources", createdResources: [rid]}}` matches the client's Open project link adapter.

Tests cover all four assigned operations through the router, assert persisted project names/types, distinct input names and duplicate rejection. All four paths have successful PostgreSQL traces. This is a blank-project executor, not an arbitrary task graph engine: folder/repository/access/deploy tasks are explicitly rejected rather than silently skipped.
