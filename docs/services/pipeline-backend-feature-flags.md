# Pipeline backend feature flags

`GET /eddie/api/pipeline-backend-feature-flags/{pipelineRid}` returns the pipeline's enabled flag names. `POST` to `/{flag}/enable` or `/{flag}/disable` changes that set, persisted in the Eddie PostgreSQL key-value store. Pipelines have separate flag sets; repeated enables and disables are idempotent. The array response follows the builder client's flag lookup.
