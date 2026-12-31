# ml training queue

`server/lib/training-runner.ts` keeps the admin runner setting (`local`, `modal`, `beam`) and also holds a small in-process job queue for training work. the runner setting picks where model studio trains: local, modal or beam. the queue runs jobs under one shared concurrency limit, two by default.

Each job has an id, a label, an executor, a state, `createdAt`, `startedAt` and `finishedAt` timestamps, and either a `result` or an `error`. States are `QUEUED`, `RUNNING`, `SUCCEEDED`, `FAILED` and `CANCELLED`.

Two executors exist:

- `local` runs an async function in the server process and passes it an `AbortSignal`. Cancelling aborts the signal, marks the job `CANCELLED` and frees the slot once the function returns.
- `subprocess` runs a command with `Bun.spawn`, writes the job input to stdin as JSON and reads the result as one JSON document from stdout. A wall clock `timeoutMs` kills the child with `FAILED`. A `memoryLimitMb` cap is enforced by sampling the child's resident size with `ps` every 200 ms, so a burst between samples can overshoot the cap briefly. A non-zero exit fails the job with the tail of stderr.

Exports for callers:

- `enqueueTrainingJob(spec)` returns `{ job, done }`, where `done` resolves with the finished job record.
- `cancelTrainingJob(id)` returns `true` when a queued or running job was cancelled and `false` otherwise.
- `getTrainingJob(id)` and `listTrainingJobs()` read live jobs and archived ones.
- `setTrainingConcurrency(n)` changes the limit for new starts and rejects values below 1.

Finished job records are written to the `kv` table under namespace `training-runner`, key `jobs`, through `persistentMap`. The archive keeps the 200 most recent records. Queued and running jobs live in memory only, so a restart drops them without a record.

Tests live in `server/test/ml-training-queue.test.ts`. They cover the limit of two concurrent local jobs, cancellation of a queued job and of a running subprocess, the timeout kill, the memory cap kill, a subprocess JSON result, a non-zero exit, a failing local job and the kv persistence of a finished record.
