# security model

every access decision goes through `authorize(rid, operation, user)` in `server/lib/access.ts`. it returns a decision with `allowed`, the resource it resolved to and a reason (`ok`, `ungoverned`, `disabled`, `organization`, `markings` or `role`).

## what authorize checks

1. it resolves the rid to a governed compass resource. branch and transaction rids resolve to their dataset, and object type rids (`ri.ontology.main.object-type.<id>`) and object rids (`ri.phonograph2-objects.main.object.<type>.<pk>`) resolve to the backing dataset. rids that resolve to nothing, and the shared compass roots, are ungoverned and pass.
2. a disabled principal is denied.
3. organization scoping. a resource belongs to the organization stamped on it or its nearest ancestor, otherwise to the first organization of whoever created it or an ancestor. a resource with neither is shared, which keeps single-tenant data from before organizations existed visible. users who are members of one or more organizations see only those. a user in no organization belongs to the default organization `ri.multipass..organization.0000`, except instance admins, who see everything.
4. markings, through `missingMarkings` in `server/lib/markings-enforce.ts`. markings are inherited down the folder tree and apply to admins too.
5. project roles, through `operationsForResource` in `server/lib/authz.ts`. with `FOSSANTIR_ENFORCE_AUTHZ=1` a user needs a role grant on the resource or an ancestor, or must have created it. without the flag the permissive default from authz applies.

an organization denial returns 404 so a foreign rid looks absent. markings and role denials return 403 `Default:PermissionDenied` with the operation and any missing markings.

## where it runs

`dispatch` in `server/router.ts` calls `checkRequest` before any service handler. it collects rids from the path, the query string and a JSON body of up to 16 MB, plus object type api names that follow an `objects`, `objectTypes` or `objectSets` segment. PUT, PATCH and DELETE need `compass:write-resource` on every rid. GET needs `compass:read-resource`. a POST needs write when its path matches an entry in `server/lib/post-writes.json` and read otherwise, because Conjure uses POST for reads too. `scripts/security/classify-operations.ts` builds that table from the client's Conjure operations: an operation whose name starts with a read verb (get, load, search, list, validate and others) is a read, everything else is a write. it currently holds 1769 write paths. on top of that, services that write through a POST call `requireWrite(rid)` or `requireWriteOn(body)` themselves: catalog dataset routes and dataset creation, compass rename, touch, trash and move, data-proxy uploads and concatenation, build2 build start, abort and policy changes, actions apply, and AIP agent and skill saves. a service that throws `AccessDeniedError` or `MarkingAccessError` gets the matching 403 or 404. every string is checked as sent, trimmed, and percent-decoded up to four more times, so a rid that a handler decodes or trims again is still checked. a non-binary body the gate cannot read in full (over 16 MB, or more than 20,000 rids) is refused with 413 instead of passing unchecked.

the query executor (`execute` in `server/query/executor.ts`) checks read access on every dataset a plan scans, so SQL, object reads, contour and anything else that runs a plan is covered even when the rid sits inside a SQL string. `foundry-sql-server` checks every referenced dataset before it runs DuckDB or a remote connection.

after a GET or POST, the router passes JSON responses through `filterResponse`. it drops array entries whose `rid`, `datasetRid`, `projectRid` or similar identity field is invisible to the caller, rid strings in arrays, and map keys that are invisible rids. when an entry has its own `rid`, only that rid decides whether it stays, and other `*Rid` fields pointing at hidden resources are removed from the entry instead. an entry without a `rid` is dropped if any of its `*Rid` fields is hidden, since it has no identity of its own. unconfined admins skip the filter when roles are not enforced.

listings that page before returning also use `visibilityFor()`, a sync predicate built once per request that applies organization, markings and (when enforcing) `compass:discover`. compass folder children, compass search and the build2 build graph filter through it.

## records outside compass

connections, credentials and marketplace installations are not compass resources, so they are claimed in a persistent map when created (`claim(rid, kind, user, parent)`). a claim records the creator and the organization, taken from the parent when there is one. claimed records are org scoped but skip the role check. credentials are claimed as `ri.fossantir.main.credential.<id>`, and a connection cannot reference a credential from another organization. when a confined user's POST or PUT returns a JSON object whose identity rid is new and ungoverned, the router claims it for that user's organization. AIP agents, skills, logic and models are compass resources and get their organization from the creator or folder.

## row and column policies

policies live in `server/lib/rlp-eval.ts`. every plan scan and every `materializedSource` is wrapped by `guard`, which adds the row filter and replaces masked columns with null. dataset previews, SQL and object reads all go through that path. raw byte paths cannot apply a filter, so the data-proxy csv, html and file downloads and `/fossantir/api/export` refuse with 403 when a policy applies to the caller. admins and holders of the bypass marking skip policies.

## organizations api

`/fossantir/api/organizations` is admin only, except `GET /current` and `GET /authorize?rid=&operation=`.

- `GET /` lists organizations, `POST /` with `{name}` creates one
- `PUT /{org}/members` with `{members: [userId]}` sets the members
- `PUT /{org}/resources/{rid}` stamps a resource and everything under it
- `DELETE /{org}` removes an organization

## tests

`server/test/security-tenancy.test.ts` loads every service and checks that each one returns 404 for a user from another organization and 403 for an organization member without a role. it also covers compass listings and search, catalog, data-proxy, sql-server, row and column masking, exports, ontology objects, actions, builds and AIP.

## audit

every audit entry stores the caller's organization in `detail.organization`, and `detail.resourceOrganization` when the resource belongs to a different one. `/fossantir/api/audit-log` accepts an `organization` filter, and an admin who belongs to an organization only ever sees that organization's entries.

## admin ui

the Access app at `/workspace/fossantir-access` has an Organizations tab to create organizations and pick their members. `scripts/security/organizations-ui.pw.mjs` drives it in chromium.

## write classification

`scripts/security/classify-operations.ts` builds `server/lib/post-writes.json` from operation names. a POST counts as a read when its first verb is a read verb, unless a later `Or` or `And` is followed by a write verb. so `getOrCreateLink`, `getNotificationsAndAcknowledge` and `renderAndUploadAttachment` are writes, while `getPublishedOrLatestModule` stays a read. the security tenancy test checks that a viewer gets 403 from `getOrCreateLink`.

## gaps

- the response filter treats any `rid` or `*Rid` field as identity, which can drop an entry that only references a hidden resource.
- the post write table comes from operation names, so a write named like a read (for example `getOrCreate`) is treated as a read.
