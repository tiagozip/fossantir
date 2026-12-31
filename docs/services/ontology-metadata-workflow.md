# ontology metadata workflows

`POST /workflow/ontology/load/{ontologyRid}/{ontologyVersion}/loadAllWorkflowsFromOntology` under `/ontology-metadata/api` reads the existing Taurus workflow table. It filters on ontology and, when the workflow declares one, ontology version. Legacy unscoped Taurus definitions belong to the default ontology. Workflow Builder definitions are not Taurus archetypes and are not included.

The bundle consumer expects a workflow map with `rid` and `workflowArchetypeReference.workflowArchetypeId`, and follows `nextPageToken`. The handler supplies a stable RID cursor with bounded page size. No tenant response capture exists.

`server/test/ontology-metadata-workflow.test.ts` creates Taurus definitions through the router, verifies ontology and version filtering, reads two cursor pages without duplicates, compares them to an unpaged read and checks an unknown version returns no workflows. A traced call reads PostgreSQL and returns 200.
