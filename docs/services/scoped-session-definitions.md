# Scoped session definitions

Multipass stores organization-scoped definitions in PostgreSQL KV. Administrators can create, replace fields on, and delete definitions. The organization endpoint returns a list; `/me` returns the active definition or null, and `/current` returns the tagged current session, including `notFound` when the selection was deleted. These endpoints do not change the authorization policy.

Verification: `server/test/scoped-session-definitions.test.ts` covers creation, field-preserving updates, organization filtering, selection, deletion and missing-definition behavior. The test checks the updated definition directly in KV and confirms deletion removes its row. Traced successful writes and deletion perform PostgreSQL work. The definition handler has its own router service identity, while Multipass delegates to it before the broader session routes.
