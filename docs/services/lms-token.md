# LMS tokens

`POST /ai-fde/api/lms-token` accepts `{name}` and returns a bearer token string, matching the authoring client's LMS token request and string response. It delegates to Multipass's token issuer rather than generating an unrelated credential store. Tokens belong to the current user, expire after one hour and are recorded in Postgres with a hash and the `language-model-service` client ID. These are ordinary user tokens; client ID is attribution, not a model-only scope restriction.

`server/test/lms-token.test.ts` checks the stored owner, name and hash, expiry, independent credentials, and acceptance by the existing authentication engine.
