# foundryml ACLs

All thirteen FoundryMlAclService operations under `/foundry-ml/api/acls` now resolve existing Compass resources and shared authorization grants. Read/access/use flags require `compass:view`, mutation flags require `compass:edit`, deletion requires `compass:delete`, and management requires permission administration. Resolution is strict, includes inherited grants and custom roles, and denies unknown resources rather than granting every flag.

Batch operations return `{acls: {rid: flags}}`, accepting the corresponding resource/objective/provider/repository/modelView ID lists. Provider, enrollment and model-view identifiers must currently identify registered Compass resources; there is no separate provider-to-resource alias mapping. The method/path contracts come from FoundryMlAclService in the bundles; generic flags and batch envelopes remain inferred because there are no ACL captures.

`server/test/foundryml-acls.test.ts` calls all operations as a non-admin reader, checks read versus edit permissions and missing resources, then changes a role and verifies the result changes. The test uses the client paths for each single and batch call; the successful lookups record PostgreSQL activity through the shared authorization store.
