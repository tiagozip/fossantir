# spark-reporter

the `spark-reporter` service is responsible for reporting and tracking the progress and status of Spark jobs.

it is mapped to the `/spark-reporter/api` prefix.

## implemented endpoints

- `POST /progress/jobs/batch`: returns the progress of spark jobs by their keys.
- `GET /log-stream-availability/{jobId}`: returns `"AVAILABLE"` or `"UNAVAILABLE"` depending on whether the job log stream is available.

## inferred endpoints

the client defines the following endpoints for `SparkReporterService`:

- `POST /owningRid/register/{jobId}/{owningRid}`
- `POST /module-metadata/{jobId}`
- `POST /module/v2`
- `POST /module`
- `POST /module/{moduleId}`
- `GET /module/job/{jobId}`
- `POST /module/job/{jobId}`
- `POST /metadata/{jobId}`
- `GET /metadata/{jobId}`
- `GET /log-stream-availability/{jobId}`
- `POST /envSettings/{jobId}`
- `GET /envSettings/{jobId}`
- `POST /progress/jobs/batch`
- `GET /{jobId}`
- `GET /{jobId}/progress`
- `POST /batch`
- `POST /{sparkModuleRid}/{jobId}/{stageId}/{attemptNumber}`
- `POST /job/{jobId}/finished`
- `POST /transactions/register/{jobId}`
- `POST /offset/{delta}`
- `PUT /queryplan/{foundryJobId}/{sparkJobId}/{planType}`
- `GET /queryplan/{foundryJobId}/{sparkJobId}/{planType}`
- `GET /queryplan/sparkJobId/{foundryJobId}/{planType}`
- `PUT /queryplan/v2/{foundryJobId}/{sparkExecutionId}/{sparkJobId}/{planType}`
- `GET /queryplan/v2/{foundryJobId}/{sparkExecutionId}/{planType}`
- `GET /queryplan/v2/sparkJobId/{foundryJobId}/{planType}`
- `PUT /queryplan/v3/{foundryJobId}/{sparkExecutionId}`
- `GET /queryplan/v3/{foundryJobId}/{sparkExecutionId}`
- `PUT /graph/rdd/{foundryJobId}/{sparkJobId}`
- `GET /graph/rdd/{foundryJobId}/{sparkJobId}`
- `GET /graph/sparkJobId/{foundryJobId}`
- `PUT /graph/queryplan/{foundryJobId}/{sparkExecutionId}`
- `GET /graph/queryplan/{foundryJobId}/{sparkExecutionId}`
- `GET /graph/queryplan/sparkExecutionId/{foundryJobId}`
- `POST /jobs/{jobId}/start`
- `POST /jobs/{jobId}/finish`
- `POST /jobs/{jobId}/dependencies`
- `GET /jobs/{jobId}/dependencies`
- `POST /{sparkModuleRid}/finish`
- `POST /resources/{jobId}/reserved`
- `POST /resources/{jobId}/released`
- `GET /resources/{jobId}`
- `POST /resources/batch`
- `POST /spark-module/{moduleId}/executors`
- `POST /incremental-resolution/{jobId}`
- `GET /incremental-resolution/{jobId}`
