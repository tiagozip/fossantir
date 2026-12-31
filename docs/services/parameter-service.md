# Workbook parameters

`ParameterService` is exposed through `/ai-fde/api/workbooks/{workbookRid}/branches/{branch}/parameters` and uses the Vector workbook store. Create and update take `{parameter}` with an `id`; branch detail returns the saved parameter list. GET on an ID finds logic nodes whose spec or inputs contain that ID and returns `{tableUsages}`; DELETE removes the parameter. Parameter state is branch-scoped and saved with the workbook.

The shape of individual table usage records is inferred; no captured example exists. `server/test/vector-parameter-ops.test.ts` calls all four AI FDE routes and checks usage discovery, branch isolation, and persisted update and deletion.
