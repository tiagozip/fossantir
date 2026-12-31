# email-service

prefix `/email-service/api`, endpoint key `emailServiceApi`.

## contract boundary

searches across `bundles/frontend` found no `emailServiceApi` references, no conjure method tables for outbound sends, and no captured responses for this service. the routes below are the only locally inferred management endpoints needed by nearby screens.

there is still no verified contract for actual outbound delivery, template send, message history or SMTP state. fossantir does not attempt to send mail.

## local routes

- `GET /suppression/{organizationRid}` reads PostgreSQL kv suppression addresses for the organization, returning `{ response, nextPageToken }` with `pageSize` and `pageToken` pagination.
- `DELETE /suppression/{organizationRid}?emailAddress=...` removes the specified address atomically and returns 204; the legacy path suffix is also accepted.
- The exported `suppressEmail` helper records an address atomically without duplicates for local delivery integrations. No outbound delivery is performed. These query arguments are established by the `SuppressionService` bundle contract; no captured success body exists. `server/test/email-service.test.ts` verifies two addresses, duplicate suppression, pagination, organization isolation, idempotent deletion, and PostgreSQL read-back. Tracing confirms PostgreSQL work for both listed operations.
- `GET /sentinel/{organizationRid}` returns that organization's stored sentinel rules, `[{ id, value }, ...]`.
- `POST /sentinel/{organizationRid}` validates a non-empty json string such as `"*.example.com"`, trims it and returns `{ id, value }`.
- `DELETE /sentinel/{organizationRid}/{ruleId}` deletes that organization's rule in PostgreSQL and returns 204, or `EmailSentinel:RuleNotFound` if that organization does not have the rule. Rules are persisted independently so concurrent creates and deletes do not overwrite one another. Unmatched `/email-service/api` paths fall through instead of returning a catch-all `{}`. `server/test/email-service.test.ts` exercises these routes through the router, creates rules for two organizations, verifies isolation and PostgreSQL read-back, deletes the selected rule, verifies it is absent, recreates a different rule, and checks repeated deletion returns the rule-not-found error without deleting the replacement. Operation tracing records the successful delete as PostgreSQL work.

unmatched paths fall through to the service's `{}` placeholder response rather than a verified conjure error because no broader contract is available.

## limits

this service stores no delivery jobs, message history, templates or smtp state. no route in the corpus establishes how foundry registers or executes outbound sends, so adding delivery would be guesswork. `server/test/email-service.test.ts` covers suppression and sentinel rule management, and a Playwright check on port 6377 logged in, opened Compass, exercised those HTTP routes and saw no service stub lines.
this service stores no delivery jobs, message history, templates or smtp state. no route in the corpus establishes how foundry registers or executes outbound sends, so adding delivery would be guesswork. `server/test/integration-scope.test.ts` now proves the implemented management routes for sentinel add/list and suppression list. the current implementation exists only so settings screens stop failing when they probe suppressions or sentinel rules.

Deleting the final suppression leaves an empty page with no next token; the suppression test verifies this result against PostgreSQL.

An administrator who belongs to an organization can only manage suppressions and sentinel rules of that organization.
