# AIP Analyst query runner

`server/lib/analyst-runner.ts` gives AIP Analyst an analysis loop. The question and the schemas of the datasets in scope go to the configured language model, which answers with one SQL query. The query is checked as read-only, run through `executeSqlQuery` from `foundry-sql-server`, and on failure the error goes back to the model for up to 3 repairs. The final result preview goes to the model once more for a short summary.

The client does not call these routes yet. They are our own, added next to the existing analysis routes in `server/services/aip-analyst.ts`.

## Routes

- `POST /aip-analyst/api/analysis/runner/ask` with `analysisRid`, `question`, optional `fromStepId`, `datasetRids` and `modelApiName`. Returns `{ step }`. The model defaults to the first one in the catalog.
- `GET /aip-analyst/api/analysis/runner/steps/<analysisRid>` returns every step in order. With `?stepId=` it returns only the chain from the root to that step.

## Step shape

`stepId`, `parentStepId`, `branchId`, `question`, `sql`, `attempts` (each `{ sql, error }` for failed tries), `columns`, `rows` (first 20), `rowCount`, `summary`, `error`, `createdAt`.

## Persistence and branching

Steps live under `queryRunner.steps` in the analysis content, and every ask writes a new analysis version. A front-end save that omits `queryRunner` keeps the previous steps. Asking without `fromStepId` continues from the latest step. Asking with an earlier `fromStepId` creates a new branch: the prompt only carries the ancestors of that step.

## Read-only check

One statement, starting with SELECT, WITH or a parenthesis, and none of insert, update, delete, drop, alter, create, truncate, attach, copy, pragma, call, set and similar keywords outside string literals and comments.

The versioned REST read (`GET /analysis/get/{analysis}/{analysisVersion}`) returns the saved analysis revision, not the latest content. Missing revisions return a Conjure not-found response.
