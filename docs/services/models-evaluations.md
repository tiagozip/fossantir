# models evaluations

`server/services/models-evaluations.ts` owns `/models/api/evaluations`, the models EvaluationsService. It is separate from the AIP evals runner in `foundry-evals.ts` and from the objective evaluation configuration under the foundryml prefix.

An evaluation set belongs to a model rid. An evaluation belongs to a set, moves through running, committed or aborted, and holds parameters, metrics, images, plots and tables.

## endpoints

- `POST` and `GET /evaluations/evaluation-sets` create and list sets, filtered by `modelRid` and paged with `pageSize` and `pageToken`.
- `POST /evaluations/evaluation-sets/batch-by-rid`, `batch-by-name` and `for-versions` look sets up.
- `POST /evaluations/evaluation-sets/{setRid}/start` creates a running evaluation.
- `POST /evaluations/{setRid}/run` creates an already committed evaluation, `POST .../latest-for-versions` returns the newest evaluation per model version.
- `GET` and `DELETE /evaluations/{rid}`, `POST /evaluations/batch` and `POST /evaluations/list`.
- `PUT /evaluations/{rid}/init`, `commit` and `abort` change the status.
- `PUT /evaluations/{rid}/log/parameters`, `log/metrics`, `log/image`, `log/plot` and `log/artifacts/table`. The last three take raw octet-stream bodies and name, caption or description in the query.
- `POST /evaluations/artifacts/table/read` and `plot/read` return the stored bytes for `evaluationRid` and `artifactName` (also accepts `name`).

## verification

`server/test/models-evaluations.test.ts` covers the 22 listed EvaluationsService operations against the PostgreSQL-backed persistent maps. It checks binary artifact bytes, persisted image data, lifecycle transitions, deletion, version and model filters, batch lookups, latest selection and pagination. Traces show PostgreSQL writes and shared service memory reads. No evaluation captures exist in `server/captured/`.

## inferred shapes

The set and evaluation view fields and the request body keys (`evaluationSetRids`, `names`, `modelVersionRids`, `evaluationRids`) are guesses. `run` does not execute any logic, it only records a committed evaluation.
