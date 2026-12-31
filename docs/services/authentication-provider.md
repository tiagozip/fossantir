# Authentication provider service

The `AuthenticationProviderService` operations are served on `/control-panel/api/authentication-provider` and `/multipass/api/providers/v2`. Providers, realm uniqueness, enrollment membership, provider-owned groups, categories and public settings are persisted in PostgreSQL. OIDC providers reuse the login provider store, so providers created through either API are immediately available to the local OIDC login flow.

The provider discriminant selects its configuration field: `{ type: "oidc", oidc: {...} }`, `{ type: "saml", saml: {...} }`, `{ type: "userDirectoryV2", userDirectoryV2: {...} }`, or `{ type: "managedByPalantir", managedByPalantir: {...} }`. Control-panel responses wrap this as `{ rid, provider }`; multipass v2 responses return the discriminated provider directly. Provider secrets and private keys are never included in read responses.

OIDC discovery fetches and validates the issuer's local `/.well-known/openid-configuration`; JWK refresh fetches the advertised set and imports each public key. SAML metadata accepts XML or a metadata URL, rejects DTD/entity documents, and extracts the entity identifier, login services and certificates in a bounded subprocess. SAML key rotation runs local OpenSSL, persists the generated key material encrypted using the shared credentials cipher, and returns the certificate, public key, fingerprint and expiry. Uploaded keystores are accepted only when their certificate and private key match, and update the public certificate fingerprint and expiry. Uploading a keystore replaces the active generated key; generating a new pair removes the uploaded keystore so SAML login uses the new key.

Directory group creation uses the shared Multipass group store. Rename, custom attributes, organization visibility and deletion are therefore visible through the regular Multipass group APIs rather than a parallel provider-only model. SCIM token rotation stores only a SHA-256 verifier and returns cleartext once.

The success shapes were inferred from the bundled `AuthenticationProviderService` bridge and control-panel consumers; no captured API body exists. Unrecognized subpaths under `/control-panel/api/authentication-provider` and `/multipass/api/providers/v2` fall through unhandled instead of returning provider-missing 404s, so operation probing distinguishes real provider routes from catch-all siblings. `server/test/authentication-provider.test.ts` covers all 39 provider operations with PostgreSQL round trips, a local OIDC/SAML fixture and real certificate generation. The tracer confirms successful state-backed or executed calls for every operation. The operation extractor maps the two provider path families to their separate API bases so the coverage probe does not mistake the wrong base for a handler. The separate SAML login and SCIM provisioning handlers consume the same persisted provider settings.

## r16 verification

All 30 operations listed as unhandled in the r15 inventory already have real implementations in this service. A fresh isolated, traced run of `server/test/authentication-provider.test.ts` succeeds for all 30: provider and group operations access PostgreSQL, discovery accesses a local OIDC fixture, and SAML metadata/key operations execute Python/OpenSSL. No external tenant is needed. The test also checks that updates through Multipass are immediately readable through control-panel with the same provider configuration.

Discovery, enrollment creation/metadata, managed-directory creation, category lookup and current-provider settings reject additional path segments before doing work. Regression cases distinguish unsupported paths from supported missing-resource responses. No new tables or parallel provider stores were necessary.

## r17 verification

The 30 previously unhandled inventory rows already had implementations. A focused extraction, probe and traced `server/test/authentication-provider.test.ts` run confirmed all 30 are handled, tested and live; the inventory now reflects those results. Group creation rejects malformed attribute arrays before writing, and attribute and description updates commit together. The tests also verify rejected group writes and provider type changes leave stored data unchanged. A full inventory rebuild remains necessary to recheck other services.

SAML provider reads always include `groupAssignmentRules: { rules: [] }` until rules are saved. The Multipass group deletion flow reads `saml.groupAssignmentRules.rules` and writes the filtered list back.
