# Pipeline exporter

`POST /ai-fde/api/pipeline-export/{pipelineRid}/sandboxes/export` exports a pipeline snapshot into an existing code repository. A successful export is stored in postgres, and `GET .../status/latest` returns that pipeline's latest real result. Pipelines without an export return the `notExported` variant.
