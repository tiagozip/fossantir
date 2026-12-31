# multipass consent

`server/services/multipass-consent.ts` handles the Conjure ConsentService under `/multipass/api/consent` and reuses `multipass-oauth2`'s persisted grants and inbound OAuth client records.

- `GET /consent` lists the current user's grants with safe client metadata and scopes.
- `GET /consent/requests/{consentRequestId}` resolves a pending OAuth consent request for the current user. Client secrets are never returned. Requests expire after ten minutes.
- `POST /consent/approve` and `/deny` accept `{consentRequestId}`, record the decision once, and return a boolean. Approving remembers the requested scopes in the same grants store used by OAuth authorization, so subsequent authorization can issue a code without prompting.
- `POST /consent/revoke` accepts `{clientId}`, removes that user's remembered approval, and returns whether a grant was removed. This does not revoke already-issued access tokens.

When OAuth authorization needs consent, it records a pending request and returns `x-consent-request-id` with its local consent page. The request/response fields are inferred from the shipped Conjure bridge and settings list code, not captured tenant bodies. The test verifies approve/deny/revoke transitions and the actual authorization redirect behavior.
