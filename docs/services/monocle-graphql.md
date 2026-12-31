# monocle graphql

`GraphQlService.query` maps to `POST /monocle/api/graphql`. `server/lib/monocle-query.ts` matches the `ret: schemas(...)` and `ret: transactions(...)` selections and resolves each `{ rid, branch }` in `variables.datasets` against the shared store: the schema of that dataset branch and its latest transaction on that branch, or `null` when none exists. the `...Unsubscribe` selections return `true`. other queries answer 400.

`server/test/monocle-graphql-operations.test.ts` reads a seeded branch and an unknown branch of the same dataset and checks they differ.
