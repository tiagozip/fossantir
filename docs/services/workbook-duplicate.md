# WorkbookDuplicateService

`WorkbookDuplicateService` handles `POST /workbooks/{workbookRid}/branches/{branch}/duplicate/imports`, `POST /workbooks/{workbookRid}/branches/{branch}/duplicate-no-import` and `POST /workbooks/{workbookRid}/branches/{branch}/duplicate` under both `/vector/api` and the `/ai-fde/api` workbook bridge.

`getImportsForDuplication` (`duplicate/imports`) inspects the branch's imported dataset and template references and returns `{rids}` for resources outside the destination folder's project that are not yet imported into that project in `compassState.imports`. `duplicate` (`duplicate-no-import`) clones the workbook and branch into `parentFolderRid` with `name`, resets output dataset bindings, persists the new workbook in PostgreSQL and registers a `vector-workbook` Compass resource, returning `{workbookRid, workbook, defaultBranch}`. `duplicateAndImportResources` (`duplicate`) also adds the required cross-project resource RIDs to the destination project's `compassState.imports`.

`server/test/workbook-duplicate.test.ts` covers same-project vs cross-project import discovery, duplication without importing, duplication with automatic project import and persisted workbook readback.
