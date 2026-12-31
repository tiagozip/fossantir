# Flink clusters and streaming jobs

`/fossantir/api/flink/clusters` is an admin-only extension. The client’s `/flink-cluster-manager/api` calls manage profiles, not jobs. The extension uses the Apache Flink REST API; it does not execute JARs in the backend process or translate them into local stream-worker jobs.

Start the optional session cluster with `docker compose --profile flink up -d flink-jobmanager flink-taskmanager`, or provide an existing Flink 1.20 cluster with REST job submission and cancellation enabled. Register the JobManager address (for the compose profile, `http://127.0.0.1:18081`). Keep the upstream REST port private and only submit trusted jobs: a JAR runs with the cluster's privileges.

| method | path relative to `/fossantir/api/flink/clusters` | effect |
| --- | --- | --- |
| POST | `/` (no trailing slash) | `{name, endpoint}` probes `/overview` and registers a cluster; returns its `rid` |
| GET | `/` (no trailing slash) | list registered clusters |
| GET | `/{rid}` | registration and live overview including available slots |
| POST | `/{rid}/jars` | upload multipart `jarfile`; returns Flink's `jarId` |
| POST | `/{rid}/jobs` | run `{jarId, entryClass?, parallelism?, programArgsList?, savepointPath?}`; returns `jobId` |
| GET | `/{rid}/jobs` | list submitted jobs with their cluster-reported states |
| GET | `/{rid}/jobs/{jobId}` | get the live job state, vertices and metrics |
| POST | `/{rid}/jobs/{jobId}/cancel` | request cancellation; poll job state for `CANCELED` |
| POST | `/{rid}/jobs/{jobId}/savepoints` | `{targetDirectory}` triggers a savepoint on cluster storage; returns `request-id` |
| GET | `/{rid}/jobs/{jobId}/savepoints/{requestId}` | poll status for completion, location or failure cause |

Cluster registrations, artifact references, submissions and the last observed job state are stored in Postgres. The cluster owns JAR bytes, job execution, savepoints and retention of completed jobs. Paths used by a job must be accessible to Flink, not just the backend. A deployment that needs failover must configure Flink HA and durable storage separately.

`server/test/flink-clusters.test.ts` starts private foreground JobManager and TaskManager processes from the Apache Flink 1.20.3 binary distribution. Install it in `~/.cache/fossantir/runtimes/flink-1.20.3` or set `FOSSANTIR_TEST_FLINK_HOME`. With Java available it runs the distribution's streaming WordCount JAR, verifies keyed counts across two input files, takes a savepoint, cancels the job, then restores it and verifies the next file increments the saved count. The test does not use a mock REST server or download runtimes.
