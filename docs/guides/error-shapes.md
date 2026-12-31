# error shapes and routing

how fossantir builds Conjure error bodies, and where the rules came from.

## the client is the spec

the shipped client bundles contain `conjure-client` itself, unminified enough to
read. three literals in the corpus define the whole contract, so none of this is
guesswork:

- `ErrorCode` — the eleven legal `errorCode` values.
- `errorCodeToStatus` — the code to HTTP status mapping.
- `ErrorType` — the `Default:*` fallback name for each code.

found in `bundles/frontend/` as:

```
(n=i||(t.ErrorCode=i={})).UNAUTHORIZED="UNAUTHORIZED",n.INVALID_ARGUMENT=…,
t.errorCodeToStatus=function(e){switch(e){
  case i.UNAUTHORIZED:return 401; case i.INVALID_ARGUMENT:return 400;
  case i.PERMISSION_DENIED:return 403; case i.NOT_FOUND:return 404;
  case i.CONFLICT:return 409; case i.REQUEST_ENTITY_TOO_LARGE:return 413;
  case i.FAILED_PRECONDITION: case i.INTERNAL: case i.TIMEOUT:return 500;
  case i.CUSTOM_CLIENT:return 400; case i.CUSTOM_SERVER:return 500}}
t.ErrorType={UNAUTHORIZED:{name:"Default:Unauthorized",…},…}
```

| errorCode | status | default errorName |
| --- | --- | --- |
| `UNAUTHORIZED` | 401 | `Default:Unauthorized` |
| `INVALID_ARGUMENT` | 400 | `Default:InvalidArgument` |
| `PERMISSION_DENIED` | 403 | `Default:PermissionDenied` |
| `NOT_FOUND` | 404 | `Default:NotFound` |
| `CONFLICT` | 409 | `Default:Conflict` |
| `REQUEST_ENTITY_TOO_LARGE` | 413 | `Default:RequestEntityTooLarge` |
| `FAILED_PRECONDITION` | 500 | `Default:FailedPrecondition` |
| `INTERNAL` | 500 | `Default:Internal` |
| `TIMEOUT` | 500 | `Default:Timeout` |
| `CUSTOM_CLIENT` | 400 | `Default:InvalidArgument` |
| `CUSTOM_SERVER` | 500 | `Default:Internal` |

note what is **not** on that list: `422`, `426`, `501` and `REQUEST_TIMEOUT` are
not Conjure statuses. a handler that answers 501 with `errorCode: "INTERNAL"`
contradicts the client's own mapping; the right pairing for "this is wired up but
cannot run here" is `FAILED_PRECONDITION`, which is a 500.

## the envelope

every error body carries exactly four fields, which is what the client's
`ConjureError` reads:

```json
{
  "errorCode": "NOT_FOUND",
  "errorName": "Compass:NotFound",
  "errorInstanceId": "ce232b78-c5c8-4866-aa97-b7834f113de4",
  "parameters": { "rid": "ri.compass.main.folder.doesnotexist" }
}
```

`errorInstanceId` is a fresh uuid per response. `parameters` is always present,
even when empty — several client guards destructure it directly.

use `server/lib/conjure.ts` rather than hand-rolling the literal:

```ts
import { resourceNotFound, conflict, invalidArgument } from "../lib/conjure";

if (!resource) return resourceNotFound("Compass:NotFound", { rid });
```

the constructors (`invalidArgument`, `unauthorized`, `permissionDenied`,
`resourceNotFound`, `conflict`, `failedPrecondition`, `internalError`) derive the
status from the code, so the pairing cannot drift. `conjureError` returns the
bare body when you need a non-standard status, e.g. the `412` on
`If-Match` mismatch in `stemma-work-state.ts`, or the `426` websocket upgrade
hint in `map-rendering-service-ws.ts` — both are HTTP-level answers that sit
outside the Conjure table on purpose.

older handlers still build error bodies by hand through `json()` from
`server/router.ts`. `json()` now runs every body through `completeErrorEnvelope`
in `server/lib/conjure.ts`: when the status is `>= 400` and the body has a string
`errorCode`, it fills a missing `errorName` with the `Default:*` name for that
code (or for the status, when the code is not a Conjure code, such as the rate
limiter's `TOO_MANY_REQUESTS`), adds an `errorInstanceId`, and defaults
`parameters` to `{}`. bodies under 400 are never touched, so job reports that
carry an `errorCode` field stay as written. `json()` also accepts a bare number
as the status, which `aip-assist.ts` relied on and which used to send a 200. the
53 bare `json({ errorCode })` sites in carbon, blobster, quiver, notepad,
solution-design, eddie and others were ported to `conjureErrorResponse`, and
`multipass.ts`'s `exactJson` and `lib/media-tokens.ts` now go through the same
helper. new code should still call the constructors and pick a real name.

## errorName is a closed vocabulary

`errorName` is not free text. the client ships ~2,300 guard sites that compare it
literally:

```js
function r(e){return e&&"Compass:NotFound"===e.errorName}
```

if the server invents a name, the guard never fires and the user gets a generic
error toast instead of the real screen. `Catalog:DatasetsNotFound`, for one,
drives a dedicated "request access" view:

```js
if((o=t.body)&&"Catalog:DatasetsNotFound"===o.errorName)
  return n??ee.createElement(EV.M,{resourceType:"dataset",resourceRid:e})
```

`docs/reference/client-error-names.json` is the extracted registry: every
`"Prefix:Name"` literal the client compares against `.errorName`, 2,279 of them.
it was built by scanning the bundles for `"X:Y"===….errorName` and
`.errorName==="X:Y"`, so each entry is a name the client actually branches on.

names the server used to invent, and their real counterparts:

| invented | real |
| --- | --- |
| `Compass:ResourceNotFound` | `Compass:NotFound` |
| `Compass:ResourceAlreadyExists` | `Compass:DuplicateName` |
| `Compass:InvalidName` / `InvalidFolder` | `Compass:IllegalName` |
| `Compass:InvalidWebLink` | `Compass:InvalidUrl` |
| `Compass:Cycle` | `Compass:CannotMoveResourcesDueToViolatedConstraint` |
| `Catalog:DatasetNotFound` | `Catalog:DatasetsNotFound` |
| `Catalog:BranchNotFound` | `Catalog:BranchesNotFound` |
| `Stemma:RepositoryNotFound` | `Stemma:RepoNotFound` |
| `Stemma:MissingName` / `InvalidSetting` | `Stemma:InvalidArguments` |
| `Stemma:CannotDeleteRef` | `Stemma:InvalidRef` |
| `Stemma:WorkStateNotFound` | `StemmaWorkState:InvalidWorkState` |

`Default:*` names are legitimate and are the right fallback when the corpus has
no service-specific name for the case.

outside the dataset slice, about 175 more invented names were reconciled the same way.
where the registry has a fitting name it is used: `Compass:FolderNotFound` and
`Compass:ResourceNotFound` became `Compass:NotFound`, `Compass:NameConflict` and
`Compass:ConflictingResourceName` became `Compass:DuplicateName`,
`Contour:DatasetNotFound` became `Contour:DatasetViewNotFound`,
`Widgets:ReleaseNotFound` became `Widgets:WidgetSetReleaseNotFound`,
`LanguageModelService:RateLimitExceeded` became `RateLimitsExceeded`,
`LanguageModelService:InvalidEmbeddingRequest` became `InvalidRequest`,
`WorkflowBuilder:BranchHeadMismatch` became `BranchHeadMoved`, and the
`Stemma:InvalidPath(s)` / `InvalidFiles` / `InvalidDestination` family became
`Stemma:InvalidArguments`. every other invented name, for example
`Build2:NotFound`, `DataProxy:FileNotFound`, `Multipass:UserNotFound` and
`Approvals:CannotReviewOnBehalfOf`, now carries the `Default:*` name for its
error code, because the client has no guard for that case and an invented name
under a real prefix only hides that. the error code and parameters did not change.

## a miss is a 404, not an empty body

returning `undefined` from a handler falls through to the router, which answers
`{}` with 200. returning `new Response(null, {status: 204})` is just as wrong.
either way the client sees a success and renders an empty shell instead of its
not-found state. unknown rids on `/compass/api/resources/{rid}`,
`/path-json`, `/parent` and `/ancestors` all used to do this; they now answer a
real 404 envelope.

## tests

`server/test/conjure-errors.test.ts` pins all of the above:

- `errorCodeToStatus` and `statusToErrorCode` against the client's switch
- the `Default:*` table against the client's `ErrorType`
- the four-field envelope and json content-type
- every `Prefix:Name` literal in `server/services/` and `server/lib/` whose prefix the client knows is a name in the registry, and every `Default:*` literal is a conjure-client default
- unknown compass rids answer 404, known rids still resolve

`server/test/error-envelope.test.ts` pins the `json()` completion, the numeric
status form, the untouched success bodies, the media read-token 403, and that no
service file builds a bare `json({ errorCode: "..." }, ...)` literal again.

the registry check is the useful one to extend: widen `DATASET_SLICE` as each
service's names are reconciled against the corpus, and the test stops the next
invented name from landing.
the registry check covers every service, so the next invented name under a
client prefix fails the test. names built with template literals are not
covered yet.
