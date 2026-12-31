# Marketplace stores

MarketplaceService routes under `/marketplace/api/marketplaces` now read and write the existing postgres kv store. Creation accepts the client-observed `{name,parentRid,markings,definition}` and returns `{marketplaceRid}`. Get and bulk lookup return stored marketplace definitions, with bulk filtering on the JSON `marketplaceBulkRequest.marketplaceRids` query argument.

Metadata PUT appends immutable numbered snapshots; GET reads latest or a one-based version. Organization managed-store settings round-trip independently. Managed-store GET and PUT lookups read the configured registry, defaulting to the two existing reference-store identifiers; PUT accepts `managedMarketplaceId`. No external store is contacted. Metadata version response and managed-store PUT argument shape are inferred; no matching captures exist.

`server/test/marketplace-stores.test.ts` dispatches all eleven operations through the router, including immutable historical metadata, monotonically increasing versions, independently created stores, organization isolation and settings replacement. Traced calls report postgres work.

The MarketplaceService endpoints use the same persistent store for creation, versioned metadata, managed store lookup and per-organization settings. Concurrent metadata PUTs receive distinct consecutive versions and preserve both historical snapshots. The regression test also resolves both managed-store identifiers through PUT, confirming that the selected identifier controls the result. Missing historical versions return 404, and rejected malformed metadata writes preserve the latest snapshot. Concurrent creation is also tested: both new marketplace definitions survive in the registry, and writing metadata to one leaves the other's initial snapshot unchanged.
