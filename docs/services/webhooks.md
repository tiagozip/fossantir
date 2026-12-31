# webhooks

the endpoint key is `webhooksApi`, with prefix `/webhooks/api`.

## contract boundary

`docs/reference/endpoints.json` supplies the prefix. searches across `bundles/frontend` found no `webhooksApi` references or Conjure method tables containing webhook service names or paths. webhook error types in Actions and WebhookExecutor are present, but they do not establish the management API. no captured webhook responses exist.

the following routes and fields are local inferences, not verified Foundry contracts.

## local routes

- GET `/webhooks` returns `{values:[],nextPageToken:null}` when empty. it accepts an optional `parentFolderRid` filter.
- POST `/webhooks` accepts `name`, `url` and optional `parentFolderRid`. it returns a record with a generated `rid`, `createdBy`, `createdAt` and `updatedAt`.
- GET `/webhooks/{rid}` returns the record.
- PUT `/webhooks/{rid}` updates its name and URL, and optionally its parent folder.
- DELETE `/webhooks/{rid}` removes it and returns 204.

paths are relative to the prefix. authorship and parent folder validation use the shared store. unknown identifiers return 404 with `errorCode: "NOT_FOUND"` and `errorName: "WebhooksService:WebhookNotFound"`. invalid requests return 400. all records are persisted to the database.

URLs are stored only. there is no outbound delivery, event subscription or execution because the corpus does not establish any such contract. unmatched paths fall through.

## verification

curl checks on port 5424 passed empty listing, create, read, update, list, delete, missing identifier and invalid URL cases. `server/services/webhooks.test.ts` covers CRUD directly, and a Playwright check on port 6377 logged in, opened Compass, created and listed a webhook through the API with no service stub lines. no client screen calls were available to verify compatibility.
curl checks on port 5424 passed empty listing, create, read, update, list, delete, missing identifier and invalid URL cases. `server/test/integration-scope.test.ts` also covers create and list behavior alongside the email-service management routes. the router loaded the module without a skip line or a stub line for these requests. no client screen calls were available to verify compatibility or any delivery path.
