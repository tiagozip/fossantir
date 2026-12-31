# Experimental ontology metadata

`/ai-fde/api/experimental` now exposes shared ontology state rather than fixed response shapes. Branch discard uses the ontology branch engine; bulk entity and action loads derive their maps from the metadata and action stores; indexing metadata, type-group migration approval, reports, and the object-database cache persist in PostgreSQL. Archive, deprecate, batched delete, direct object-type delete, and type-group assignment mutate the existing ontology store and are visible to later loads.

The object-set bulk loaders accept explicit object type IDs or RIDs and saved object-set resource RIDs. The relation variant derives link relations and includes persisted indexing metadata. Cache invalidation clears a materialized object-database lookup, and tag migration completion inspects persisted provenance dependents.

`PUT /experimental/ontology/earliestAttribution` reads the earliest persisted modification for an `entityRid` (or the first `entityRids` entry). New ontology versions record their author and timestamp; versions created before attribution recording expose their version without inventing an author or time. Unknown entities return a null attribution. The exact request and response fields are inferred because the bundle exposes only the operation name and path.

Marketplace registration records pending object-type and action descriptors for known block-set versions. `PUT /experimental/marketplace/{ontologyRid}/{blockSetInstallationRid}/clearPreallocatedDescriptors` removes those pending descriptors from the persisted installation engine while retaining installed blocks. Unknown or cross-ontology installations return not found.
