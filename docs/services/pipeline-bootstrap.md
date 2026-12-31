# pipeline bootstrap

`POST /bootstrap-pipeline/time-series-backing-object` is mounted at `/eddie/api` (the client caller) and `/ai-fde/api` (the operation inventory). Its observed request is `{syncRid, datasetRid, seriesIdColumn, valueColumn, timeColumn, newObjectTypeName, ontologyRid, newObjectTypeId}`; its observed response fields are `{pipelineRid, sandboxId, sandboxVersionId}`.

The handler validates the source dataset, its schema columns and the existing time-series sync in their shared stores, then creates a real Eddie pipeline and snapshot persisted in `eddie/pipeline-state`. The graph projects the three source columns into a backing dataset output and retains the ontology, object type and sync configuration in `timeSeriesBackingObject`. Bootstrap does not deploy the graph or create the ontology object type; those remain separate operations. The tests verify persisted pipeline/version IDs, the graph and configuration, invalid columns, and successful buildability checking.
