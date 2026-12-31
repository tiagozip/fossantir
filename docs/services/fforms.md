# fforms

prefix `/fforms-server/api`, from `fformsApi` in `docs/reference/endpoints.json`. the conjure services are `FormsMetadataServiceV1`, `FormsDefinitionsServiceV1`, `FormsEntriesServiceV1`, `FormsManagementServiceV1`, `FormsPermissionsServiceV1` and `FormsProxySearchServiceV1`. paths and methods come from the fforms app bundle `2e670b521b13da585ce751cac62d83a0e22aa162276d4d4420f7bed95b614a81.js` and the entries editor `e61bc2cfd035f1529adbda7ef3609afb07c0c7d5757426df1da3c5aa791a2547.js`. no captured bodies exist, so the shapes are inferred from how the client reads them.

code: `server/services/fforms.ts`, tests: `server/test/fforms.test.ts`. entry writes reuse `entryEdit` from `server/services/objects-writeback.ts`.

## forms

two kinds of forms exist.

- derived forms: one per dataset resource, `ri.fforms.main.form.<dataset name>`, version 1, published, origin `objectType` with the dataset name as `objectTypeId`. the sheet has one `Text` field per schema column. these are not stored. fforms now registers each derived form as a Compass resource of type `foundry-form` under the dataset's parent folder, so folder listings can open them. editing, versioning, publishing or deleting one copies it into the store first (deleting adds it to a tombstone list).
- created forms: `ri.fforms.main.form.<uuid>`, stored in the kv namespace `fforms`, key `state` (`forms` and `deleted`), so they survive restarts. they are listed in their compass folder. a compass rename wins over the stored name, and deleting the form drops the resource.

a version is `{formVersion, versionName, origin, sheet, formFlags, postSubmissionSettings, isPublished, created:{time,userId}, editVersionId}`. at most one version of a form is published.

## endpoints covered

management:

- `POST /forms/v1/create` body `{origin, parentFolderRid, name}`, returns `{formId}`. creates an unpublished version 1 with an empty sheet. a missing name defaults to "Untitled form" (the create-form chooser leaves `name` out when the parent comes from the URL). a missing origin or an objectType origin with no dataset gives 400 `FormDefinition:CreateFormForOriginNotAllowed`. when `parentFolderRid` is a folder or project, the form becomes a compass resource of type `foundry-form` in it (see `docs/apps/fforms.md`), and existing stored forms are registered at startup.
- `POST /forms/v1/create-autosaved` same, taking the sheet, flags and settings from the body.
- `DELETE /forms/v1` body is an array of form ids (or `{formIds}`), 204.
- `POST /forms/v1/publish/{formId}/{formVersion}` publishes one version and unpublishes the others, 204. It is also routed under `/ai-fde/api` to the same store and access checks. `DELETE /forms/v1/publish/{formId}` unpublishes, 204.

definitions (`sheetConfigVersion` is always `V1`):

- `GET /definitions/v1/latest/{formId}/{sheetConfigVersion}`, `GET /definitions/v1/published/{formId}/{sheetConfigVersion}`, `GET /definitions/v1/{formId}/{version}/{sheetConfigVersion}`. unknown forms or versions give 404 `FormDefinition:NotFoundOrNoPermission`, which the client handles.
- `POST /definitions/v1/published/bulk/{sheetConfigVersion}` body is an array of form ids, returns a map from form id to definition, leaving out forms with no published version.
- `POST /definitions/v1/{formId}` createNewVersion, returns `{formId, formVersion}`.
- `PUT /definitions/v1/{formId}/{version}` updateDefinition, `PUT /definitions/v1/origin/{formId}/{version}`, `PUT /definitions/v1/versionName/{formId}/{version}`. all 204.

definition body: `{locator, resourceMetadata:{name,description}, definition:{metadata:{isPublished,origin}, formFlags, sheetConfig:{sheetConfigVersion,sheet}, postSubmissionSettings?}, validation:{isSchemaValid, valueTypeValidators}}`.

metadata:

- `POST /metadata/v1/origin` body is the origin. returns one entry per form (the published version, else the latest) whose origin matches.
- `GET /metadata/v1/{formId}` returns every version, newest first, `[]` for unknown forms. an entry is `{locator, resourceMetadata, metadata:{isPublished, origin, versionMetadata:{versionName, created, editVersionId}}, formFlags}`.

permissions:

checks go through gatekeeper's `operationsForResource`, so they follow compass role grants for the signed-in user (user, group and Everyone grants, inherited down the folder chain, with admins getting manage everywhere). the role is read from the form's own compass resource when it has one, from the origin dataset for forms derived from object types, and otherwise from the parent folder. view lets the user read the form, edit lets them edit drafts and publish, and manage lets them delete. no-origin forms count as editable by any active user.

- `GET /permissions/v1` lists the origin types the user can create forms for. `OBJECT_TYPE` is offered only if the user can edit at least one object type's backing dataset. `NO_ORIGIN` is always offered to active users. `FUSION` is offered when the user can edit at least one fusion document. `FLOWS` stays unavailable.
- `POST /permissions/v1/form/{formId}` returns `canManageForm` (manage on the form), and `canEditUnpublished` and `canCreateNewUnpublishedVersion` (edit on the form). when the body carries an origin it adds `canManageFormOnOrigin`, which is edit on the origin dataset. the client throws if that is null for a request with an origin. all four are false for forms the user cannot see.
- `POST /permissions/v1/manage-origin` returns edit on the origin dataset as a boolean.
- forms the user cannot view answer 404 `FormDefinition:NotFoundOrNoPermission`, and they are left out of `metadata/v1/origin`, `published/bulk` and entries reads. a user who can view but not edit gets 403 `FormDefinition:NotFoundOrNoPermission` (`PERMISSION_DENIED`) on new versions, definition updates and publish or unpublish, and the same error on delete without manage. creating a form or setting its origin needs edit on the origin dataset and on the parent folder, otherwise 403 `FormDefinition:CreateFormForOriginNotAllowed`. entry writes and attachment uploads need edit on the origin dataset, otherwise 403 `FormEntries:PhonographEntryParseError`.

proxy search: `POST /proxySearch/v1/searchDatasetColumn` takes `{datasetRid, columnName, filters:[{columnName, input, values}], queryString, optionsCountLimit}` and returns `{options: string[]}`: distinct, non-empty values of the column, filtered by `columnValueFilter` values and a case-insensitive contains match, sorted, capped by the limit. `datasetRid` may be a dataset name. errors: `FormsProxySearch:DatasetNotIndexed` (404), `Default:InvalidArgument` (400) and `FormsProxySearch:IllegalCharactersInQueryString` (400, backslash and control characters).

entries (only forms whose origin is an object type backed by a dataset):

- `POST /entries/v1/{formId}/get` and `POST /entries/v1/bulk/get` take phonograph entry ids (`{type:"phonograph", phonograph:{objectId}}`) and return `{type:"phonograph", phonograph:{entryId:{objectId}, baseVersion, editsVersion, entityVersion, values:{<column>:{editable, value:{type:"stringValue", stringValue}}}}}`. `editsVersion` is the number of logged edits for the object. the object id is `ri.phonograph2-objects.main.object.<type>.<encoded primary key>`.
- `POST /entries/v1/bulk/create` body `{<formId>: [{type:"phonograph", phonograph:{properties, links}}]}` and `POST /entries/v1/bulk/update` (entries carry `objectId` and the three version fields). both validate every entry first (nothing is written when one fails), then write the dataset CSV and the object edit log through `entryEdit`, and return `{<formId>: [{type:"phonograph", phonograph:{objectId}}]}`. properties are `stringValue`, `dateValue` (`isoString`), `stringArray`, `dateArray` and `createAttachmentValue`; arrays are joined with `;`.
- attachments: the Attachments field uploads each file with `POST /entries/v1/{formId}/attachment/create?fieldUri&filename&fileSize&contentType` (body `application/octet-stream`) and reads the response as the attachment rid. the server stores the bytes through blobster (`putBlob`, kept in memory and in kv namespace `blobster`, served at `/blobster/api/salt/{rid}`), returns a `ri.blobster.main.blob.<uuid>` rid and keeps a draft for that form. in default mode the client then submits the rid as a plain `stringValue`/`stringArray`. in subfolder mode it submits `{type:"createAttachmentValue", createAttachmentValue:{attachmentRids, subfolderName, subfolderRid}}`. both store the rids in the column (joined with `;`). once the row is written, each draft becomes a compass resource of type `fforms-attachment` named after the file. it goes in `subfolderRid`, else the field's `options.uploadFolder`, else the form's folder. this is why the client's `putMissingFilenames` (compass `getResources`) shows the filename. a `createAttachmentValue` rid that was not uploaded to this form, or a field with no folder to finalize into, is a 400 `PhonographEntryParseError` before anything is written. a draft that cannot be finalized after the write gives a 500 `FormEntries:EntriesCreatedOrUpdatedButFailedToFinalizeAttachments` with a comma-joined `fileRidsThatFailedToFinalize`. the client treats that as success when every listed rid is one it sent.
- links: `phonograph.links` is `{<linkTypeId>: {linkChanges:[{linkedObjectRid, changeType:{type:"linkAdded"|"linkDeleted"}}]}}`. links are foreign keys (`linkTypeDefs`), and a link type matches by id or rid. when the entry is on the many side (`toObjectType`, e.g. an order linking to a customer), its `toKey` column is set to the linked object's `fromKey` value, or cleared for `linkDeleted`. when the entry is on the one side, the linked object is updated through `entryEdit` after the entry is written: its `toKey` is set to the entry's key, or cleared for `linkDeleted` if it still points at the entry. an unknown link type, an unknown linked object or a link type that does not connect the two types is a 400 `PhonographEntryParseError` before anything is written. a failed write on the linked object gives `FormEntries:PhonographEntryFailedCreateLink` with `objectRid`.
- errors: `Phonograph2:RowAlreadyExists` (409), `Phonograph2:ColumnsNotFound` (400), `Phonograph2:InvalidColumnsForPrimaryKeyValue` (400, primary key missing), `Phonograph2:EditsVersionMismatch` (409, stale `editsVersion`), `FormEntries:PhonographEntryParseError` (400, other validation failures), and `FormDefinition:NotFoundOrNoPermission` (404) for unknown forms.

## fusion-origin forms

a fusion origin is `{type:"fusion", fusion:{documentRid, regionId}}`. the region lives in fusion's `RegionsServiceV1` (see `docs/services/fusion.md`), and form fields map to region column ids. edit access to the origin is edit on the fusion document, and a region that does not exist counts as not editable.

- reads: `{type:"fusion", fusion:{rowId}}` returns `{type:"fusion", fusion:{entryId:{rowId}, values:{<columnId>:{editable, value:{type:"stringValue", stringValue}}}}}`. `{type:"fusionPkey", fusionPkey:{pkeyValue}}` returns the same under `fusionPkey`, matching the region's first column.
- `bulk/create` takes `{type:"fusion", fusion:{properties}}` and appends one region row per entry. `bulk/update` takes `{type:"fusion", fusion:{rowId, properties}}` or `{type:"fusionPKey", fusionPKey:{pkeyValue, properties}}`. both return `{type:"fusion", fusion:{rowId}}`.
- every entry is checked before anything is written. an unknown column id or unsupported value is 400 `Default:InvalidArgument`, and an update for a missing row is 404 `Default:NotFound`.

## gaps

see the fforms-server section of `docs/todo.md`.
