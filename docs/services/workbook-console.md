# Workbook consoles

ConsoleV2Service is available under the Vector API and the ai-fde bridge. SQL commands execute in isolated in-memory DuckDB instances with external access and extension loading disabled. Results are scoped by user, workbook, branch, console and language. Poll returns the client's `result` or `partialResult` union with stdout, stderr and visualizations. Cancellation interrupts a running query; reset cancels and removes that console's results.

Only SQL SELECT statements are supported. Python and R report an unsupported-language error instead of pretending to execute. Commands time out after five seconds, output is limited to 100 rows and 64 KB, and at most four commands run concurrently. Job state is in memory and expires after five minutes. Persistent REPL variables, workbook data-node inputs and plots are not implemented. Tests execute arithmetic queries, reject external reads and mutations, and verify result scoping, cancellation and reset.
