# transform generator

`GET /taurus/api/{workflowRid}/transform` reads a persisted taurus workflow and compiles its enabled rules into a pyspark snippet (`{codeSnippet}`). Conditions use the same operators as the workflow executor (`eq`, `ne`, `lt`, `lte`, `gt`, `gte`, `in`, `contains`, `isNull`, `notNull`); `and` or `or` logic joins conditions, and rule outputs are unioned. Unknown workflows return a 404 and unsupported operators return a 400.

`server/test/transform-generator.test.ts` asserts successful status, creates and modifies a persisted workflow, checks the generated predicate changes, and checks the missing-workflow 404. The r15 targeted trace records postgres state for the successful GET. The test verifies code generation, not execution in a Spark cluster.
