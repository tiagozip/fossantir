# StreamWorkerService diagnostics

The three GET diagnostics live under `/stream-worker/api/stream-worker/{runRid}/{podName}`: `heapdump`, `heaphistogram`, and `threaddump`. The bundle specifies binary responses. No diagnostic success capture is available.

All resolve runs through the existing job tracker and catalog store. Histogram counts and bytes are computed from the run's committed transaction files. The local profile includes file paths and sizes; the thread description includes persisted run status, branch and dataset. These are local diagnostic summaries, not genuine JVM HPROF snapshots or remote thread introspection. The legacy binary headers are retained for compatibility.

`server/test/stream-worker-diagnostics.test.ts` creates and flushes a tiny catalog transaction, verifies the exact diagnostic values, then removes the run and verifies all three routes return WorkerNotFound. All three successful calls show shared job-tracker memory in the operation trace.
