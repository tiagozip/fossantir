# Constraint verification

Multipass evaluates category allow lists, required markings, and default-denied marking types against the shared marking directory. Resource checks use inherited markings and require read access. V2 accepts an array of `{constraint, markingIds}` and returns ordered booleans; the legacy forms accept one check or a batch. Legacy response shapes and precise policy semantics are inferred, not captured. Router-dispatched tests verify all four `/multipass/api/authz/constraint` operations, including inherited markings through both resource-aware routes and rejection after a marking is retired in PostgreSQL. Traces show `pg` for every operation; the alternative object-set and blobster bases produced by extraction are not the Multipass contract.

V2 indexes the active marking directory once per request and preserves input order, including checks with duplicate or unknown marking IDs.
