# SapOdataInterventionService

`GET /magritte-coordinator/api/interventions/sap-odata/sources/{sourceRid}/affected-syncs` reads the coordinator's existing source and extract records. It returns that source's `batchExtractRids` and `streamingExtractRids`, using the local runner's explicit `streaming` configuration to distinguish the lists and including the coordinator's separate streaming extract records. This is a local source inventory, not a probe of an SAP installation or a determination of remote migration readiness.

The router test distinguishes two sources and both extract classes, including a separately registered streaming extract. The successful inventory reads trace shared coordinator state.
