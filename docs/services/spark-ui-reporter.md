# spark-ui and spark-reporter

spark-ui serves the Spark history REST API v1 under `/spark-ui/api/v1`. spark-reporter stores the Spark summaries that runs post and gives spark-ui its data.

## applications

`GET /spark-ui/api/v1/applications` lists two kinds of application:

- every build run in `server/lib/build-runs.ts`. The application id is the build rid, the name is the job rid, and the single attempt carries the start time, end time and completion flag from the run. A build run has no jobs, stages, executors or sql until it posts a summary.
- every run posted to the reporter. A posted run with the same application id replaces the build-run stub.

`?status=running` and `?status=completed` filter the list by the attempt completion flag.

`GET /spark-ui/api/v1/applications/{id}` returns the application info. An unknown id returns a 404 with `errorCode` `NOT_FOUND` and `errorName` `SparkUi:ApplicationNotFound`.

## sub-resources

`/jobs`, `/stages`, `/executors`, `/environment` and `/sql` derive from the posted report:

- jobs take their task and stage counts from the tasks whose stage id is in the job's `stageIds`.
- stages take their task counts, run time and byte totals from the tasks that match the stage id and attempt id.
- executors group tasks by `executorId`. `hostPort` comes from the first task seen for that executor.
- environment reports the java and scala versions and the spark properties. The other lists are empty.
- sql lists each execution with its job ids split by job status.

The fields are the subset the client reads. Spark fields that fossantir cannot fill, such as GC time and memory metrics, are zero. `/jobs/{id}`, `/stages/{id}` and the per-attempt routes are not implemented.

## posting a run

`POST /spark-reporter/api/spark/applications` takes a report with `applicationId`, `startedAt` and optional `name`, `user`, `completed`, `finishedAt`, `environment`, `jobs`, `stages`, `tasks` and `sql`. It replies 201 with the application id, and 400 when `applicationId` or `startedAt` is missing. Code inside the server can call `recordSparkRun` from `server/services/spark-reporter.ts` directly.

Reports persist in the `kv` table under the `spark-reporter` namespace.

## tests

`server/test/spark-ui-reporter.test.ts` records a run and checks each route. `server/test/spark-reporter.test.ts` covers the Foundry progress endpoints that share the reporter service.
