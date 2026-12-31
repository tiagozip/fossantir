# support manager

`supportManagerApi` maps to `/support-manager/api` in `docs/reference/endpoints.json`.

searches of the unpacked JavaScript found no `supportManagerApi`, `SupportManager`, `/support-manager`, or support/ticket Conjure service calls. no captured support-manager response exists. the help menu contains a "View support tickets" label, but that does not establish an API contract.

this module provides a local ticket implementation. these paths and fields are inferred, not verified Foundry contracts. client screen compatibility remains unverified.

- `GET /tickets` returns `{values: [], nextPageToken: null}` initially and includes tickets created in this process.
- `POST /tickets` accepts a nonempty `subject` and optional `description`. it returns a ticket with `rid`, `subject`, `description`, `status`, `createdBy`, and `createdAt`. the author comes from the shared store.
- `GET /tickets/{rid}` returns a stored ticket.
- `DELETE /tickets/{rid}` removes a stored ticket and returns 204.

unknown ticket identifiers return 404 with `errorCode: NOT_FOUND` and `errorName: SupportManager:TicketNotFound`. invalid subjects return 400. other paths fall through. tickets are persisted in postgres.

verified with tests and curl: empty listing, create/read/list/delete round trip, and unknown-ticket 404. the startup log contained no router skip line. no browser screen was tested.
