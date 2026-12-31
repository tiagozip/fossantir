# DslService

The ai-fde base serves POST `/v1/dsl/compile` and `/v1/dsl/batch/{check,compile,evaluate}` through the existing codex DSL compiler and evaluator. The codex-hub routes remain available. Batch bodies are ordered arrays; compile/check accept closures with a program and typed inputs, and evaluate accepts `dslClosure` plus `evaluations` with positional arguments. Invalid programs produce span diagnostics instead of executing. Tests exercise valid and invalid programs, batch ordering and computed numeric results.

Contracts come from the bundled DslService bridge and the existing codex-hub implementation; no matching captured response is available.
