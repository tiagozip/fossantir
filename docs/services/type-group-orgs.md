# Type group organizations

`PUT /type-groups/orgs` replaces the organization RID list for each type group in `organizationRidByTypeGroupRid`; `PUT /type-groups/orgs/get` returns that mapping for the requested `typeGroupRids`. Lists are deduplicated and persisted in the shared PostgreSQL key-value store. The client uses the ontology metadata endpoint; the ai-fde endpoint also exposes these operations for the operation inventory.
