# spark reporter metrics

`server/services/spark-reporter-metrics.ts` serves `SparkReporterModuleMetricsService` under `/spark-reporter/api/metrics`. Everything lives in postgres: Spark application reports in kv `spark-reporter/applications`, and captured JVM diagnostics in kv `spark-reporter/diagnostics:{jobId}`, with JFR bytes kept base64 under `spark-reporter/jfr:{jobId}:{executorId}`.

A job id can be a job rid, whose locator after the fourth segment is used, or a locator, optionally ending in an attempt suffix (`.N`). An exact key wins. If there is none, the id falls back to the key without the attempt suffix. A job is known when it has a Spark report, captured diagnostics or a job tracker run. Unknown jobs get 404 `SparkReporter:JobNotFound`.

## client operations (GET)

- `/metrics/executors/{jobId}` (`getExecutorIds`): the distinct executor ids from report tasks and captured stack traces or JFRs, without `driver`, in numeric order. The client adds `driver` itself.
- `/metrics/stack-trace/{jobId}` (`getAllStackTraces`): a map from executor id (`driver` plus every known executor) to the `StackTracesOrError` union. That is `{type:"executorStackTraces", executorStackTraces:{stackTraces}}`, or `{type:"error", error}` when nothing has been captured for that executor. The client moves `driver` to the first tab.
- `/metrics/stack-trace/{jobId}/{executorId}` and `/metrics/stack-trace/{jobId}/driver` return `{stackTraces: ThreadStackTrace[]}`. Each `ThreadStackTrace` is `{threadId, threadName, threadState, holdingLocks: string[], stackTrace: string[]}`, as read from the job tracker stack trace table. For the driver, the parsed jstack is used when no structured capture exists.
- `/metrics/stack-trace/{jobId}/driver-jstack` parses the stored raw `jstack`/`jcmd Thread.print` text into the same `{stackTraces}` shape. It reads thread names, `#id`, `java.lang.Thread.State`, `at` frames and `- locked <addr> (a Class)` lines.
- `/metrics/memory-histogram/{jobId}` returns a string, which the client renders in a `<pre>`. The stored `jcmd GC.class_histogram` text is parsed, re-ranked by bytes and rendered again with a computed total.
- `/metrics/jfr/{jobId}/driver` and `/metrics/jfr/{jobId}/executor/{executorId}` return the stored recording as `application/octet-stream`. The client downloads it as `{locator}.{driver|exec-N}.jfr`.

Each operation returns a 404 with a specific error name when nothing was captured: `StackTracesNotFound`, `JstackNotFound`, `MemoryHistogramNotFound` or `JfrNotFound`.

## capture side (our extension, PUT)

The client never writes these. A Spark driver or agent pushes diagnostics with PUT on the same paths:

- `PUT /metrics/stack-trace/{jobId}/{executorId}` with JSON `{stackTraces: ThreadStackTrace[]}` (validated), or with raw jstack text.
- `PUT /metrics/stack-trace/{jobId}/driver-jstack` with raw jstack text.
- `PUT /metrics/memory-histogram/{jobId}` with raw `GC.class_histogram` text. The body needs at least one parsable row.
- `PUT /metrics/jfr/{jobId}/driver` and `PUT /metrics/jfr/{jobId}/executor/{executorId}` with raw bytes. The bytes must start with the `FLR\0` magic and be at most 8 MiB.

The service does not attach to live JVMs itself. The local transform shim runs no Spark JVM, so captures only exist once something pushes them. Stack traces are never made up from task metadata.

`server/test/spark-reporter-metrics.test.ts` exercises all eight GET operations through router dispatch. It verifies executor selection across attempts, parsed and per-executor traces (including structured driver capture replacing only the driver's jstack fallback), histogram totals and byte-for-byte JFR round trips with independent per-executor replacements. All eight have successful PostgreSQL-backed traces. The operation extractor maps `SparkReporterModuleMetricsService` to `sparkReporterApi`.
