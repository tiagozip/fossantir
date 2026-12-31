# Code security tokens

SecurityService's authoring operations use `/code/api/security`. Bundle consumers pass `{repositoryRid}` to `gitToken`, `{capabilities: ["SUPERREPO_PREVIEW"]}` to `superRepoToken`, and `{secret, projectRids, thirdPartyApplicationRids}` to `token/store/projects`. No captured success bodies exist.

Git and super-repository token requests issue real short-lived API tokens through the existing Multipass issuer. The API token table stores their hashes; repeated requests reuse an enabled token with at least an hour remaining. Token caches are keyed by caller and repository or sorted capability set, encrypted using the shared credentials helper, and persisted in PostgreSQL KV. Missing repositories, malformed capabilities and inaccessible resources are rejected. Issued tokens work with the existing Basic Git authentication path.

Secret storage hashes the supplied secret and persists an encrypted, caller-owned association. Project storage validates existing accessible Compass projects and records project/application selections. Retrieval requires the same caller and a matching repository or project scope. Unknown secrets return 404 rather than a default credential. Responses retain `{gitToken}`, empty storage acknowledgment and bare-string retrieval shapes. Scope checks apply to issuance and secret retrieval; these are ordinary short-lived Multipass tokens, not a separate Git-only authorization system.

`server/test/code-authoring.test.ts` checks issuance, reuse, distinct scopes, Basic authentication, invalid inputs, project storage and retrieval. All three assigned authoring operations trace PostgreSQL activity. Jemma security enforcement is documented in [jemma.md](jemma.md).
