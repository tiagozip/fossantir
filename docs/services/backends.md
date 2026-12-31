# Pipeline backend conversion

`PUT /backends/{pipelineRid}/convert` on Eddie and the ai-fde compatibility base preserves the supplied snapshot graph, updates its backend runtime settings, adds streaming mode for Flink and removes it for batch backends. The last converted snapshot is stored in PostgreSQL. Supported local runtime names are Spark, DataFusion and Flink; the operation does not claim to execute those external runtimes.
