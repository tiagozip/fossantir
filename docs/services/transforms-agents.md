# transforms agents

`TransformsAgentsService` has three POST operations: `/deployAgent`, `/agentDeployments/{agentDeployment}/status`, and `/agentDeployments/bulkAgentStatus`.

The client bundle `963694e3…js` actually constructs its client with `/transforms-agents-service/api`, despite the operation inventory assigning `aiFdeApi`. Both bases are mounted. The observed deployment input is `{targetRepositoryRid, definition: {type: "conversionAgent", conversionAgent: {targetTransformsFiles: [{filePath}], sourceComputeEngine: "PYSPARK", targetComputeEngine: "POLARS", pullRequestStrategy}}}`.

The local implementation analyzes the repository's current committed Python files, identifies Spark imports and groups candidate files for review. It persists the immutable analysis and commit hash through the existing postgres kv helper. Individual and bulk status calls read those persisted records, enforce repository access and omit absent bulk ids. Explicit missing files/repositories fail instead of creating phantom deployments. The bulk request accepts `{agentDeployments: [id]}` or an id array; response/status envelopes are inferred because no consumers or captures establish them.

This is a real local analysis deployment, **not an automatic Spark-to-Polars converter**. `NEEDS_REVIEW` explicitly means candidate files need conversion; `NO_CHANGES` means no Spark imports were detected. It does not claim a running background agent, successful conversion or create empty pull requests. Per-transform grouping currently falls back to per-file groups. Full code rewriting and pull-request generation remain future work.

`server/test/transforms-agents.test.ts` tests persisted status, bulk selection, immutable commit snapshots, no-change analysis, both endpoint bases and invalid/missing input. All three listed operations show postgres work in the tracer.
