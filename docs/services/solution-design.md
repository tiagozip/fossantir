# Solution design patterns

`GET /solution-design/api/pattern/{patternRid}` resolves a pattern from the existing solution-design store, returning its RID, category, metadata and nested diagram pattern. Unknown RIDs return Conjure NOT_FOUND. Patterns created with `/pattern/generate` are available through this lookup and are saved through the existing PostgreSQL KV writer.

The contract is `SolutionDesignService.getPattern` in the frontend bundle. `server/test/solution-design-pattern.test.ts` generates a custom diagram, retrieves its exact metadata by RID, and checks unknown-RID rejection. The operation tracer observes shared pattern-store memory rather than a canned response. No schema changes are needed.
