# User intake form submissions v2

`UserIntakeFormSubmissionServiceV2` uses `/multipass/api/user-intake/v2`, confirmed by the client `fetchClient(..., "multipassApi")`. All 20 submission operations are implemented in `server/services/user-intake-submission.ts` and exercised by `server/test/user-intake-submission.test.ts`.

The service reuses published forms from `user-intake-configuration-v2` in the PostgreSQL kv store. Linked OIDC provider configurations take precedence over the password provider configuration. Only published versions can be submitted. Input IDs must exist in the form; response unions use the client fields `type`, `text`, `select`, `multiSelect`, `multiText`, `date`, `acknowledgement`, and `file`. Submission bodies contain `configurationVersion`, `formId`, `responses`, and `fileData` (uploads are referenced by file ID in responses).

## Operations

- `GET /forms`, `GET /forms/user/{userId}`, `POST /forms/batch`: current published form state, latest submissions, revocation and restricted-period controls. Batch accepts user IDs and returns a map.
- `POST /submissions`, `POST /submissions/users/{userId}`: store a submission and return its RID as a JSON string. The latter requires the target user or an administrator.
- `POST /submissions/{submissionRid}/update`: validate and update an existing submission, preserving its RID, original invocation time and revocation flag; append history under a transaction lock.
- `POST /submissions/latest`: accepts form IDs, returns a map of latest submissions belonging to the caller.
- `POST /submissions/security-rid/bulk`: accepts submission RIDs, returns their security resource RIDs after ownership checks. Locally a submission is its own security resource.
- `POST /file`: stores up to 5 MiB of streamed bytes in PostgreSQL and returns `{fileId}`.
- `GET /submissions/{submissionRid}/input/{inputId}/file`: resolves the file response, checks submission ownership and returns the original bytes. References to other upload owners are rejected during submission.
- `PUT /forms/{formId}/users/{userId}/revoke`, `PUT /user/{userId}/revoke`: administrator revocation of matching submissions. Subsequent state reads report access denied.
- `PUT /users/{userId}/prevent-restricted-access-period`: administrator replacement of the selected form IDs; reads expose this state and require the current version rather than allowing the minimum-required version for those forms.
- `POST /submission/regex`: an array of `{inputId, regex, value}` becomes an ordered boolean array of full-string matches. Evaluation is isolated in a Bun subprocess with size bounds and a one-second deadline; invalid expressions return 400.

The six challenge operations are `POST /challenge/{challengeId}/file`, `GET /challenge/{challengeId}/forms`, `POST /challenge/{challengeId}/submissions`, `POST /challenge/{challengeId}/submissions/latest`, `GET /challenge/{challengeId}/submissions/{submissionRid}/activity`, and `GET /challenge/{challengeId}/submissions/{submissionRid}/input/{inputId}/file`. They use persisted expiring, user-bound challenges issued by the internal `issueIntakeChallenge(userId)` helper. Challenge tokens are stored hashed and isolate submissions and files from other challenges. Activity pages return stored history in `{values, nextPageToken}`. Unknown, expired, wrong-user and cross-challenge access returns 404.

## Inferred semantics and remaining integration

There are no captured response bodies for this service. Submission request unions, file upload response and RID update response follow actual client call sites; batch/read envelopes and simplified approved-state semantics are inferred. Submissions currently become approved immediately, not approval tasks. Required/nested conditional input validation and provider-specific approval settings are not evaluated. The GraphQL gateway still has its independent canned `userIntakeFormStates` resolver; this change covers the listed Conjure operations, not that resolver. The login flow does not yet invoke `issueIntakeChallenge`; local challenge callers must use the internal helper and an authenticated user context. Anonymous enrollment and approval-task integration remain follow-up work.

The traced test run records `state:["pg"]` for all 19 stateful operations and `state:["exec"]` plus compute for regex validation. Tests dispatch every operation through the router, including JSON request parsing and binary upload/download. Additional regressions cover stranger attempts to update submissions or administer another user's access, duplicate response IDs, clearing restricted-period controls, activity offsets, and separation of challenge submissions from the authenticated user's latest submissions. The r14 verification run of both user-intake test files passed three tests and 122 assertions, with all 25 operations across the two services traced successfully.

The explicit `multipassApi` binding in `scripts/operations/extract.ts` predates r17. The r17 targeted probe and traced tests confirm all 20 operations are handled, tested, live, and verified, despite stale rows in the checked-in inventory. The tests also distinguish one-form revocation from all-form revocation and verify that challenge uploads and latest submissions cannot cross challenge boundaries. Regenerate the shared inventory after the swarm merge.

An administrator confined to an organization can read, submit for, revoke and restrict only users who share an organization with them. Platform administrators reach everyone.
