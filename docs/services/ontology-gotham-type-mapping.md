# Ontology type mapping

`OntologyMetadataGothamTypeMappingService` is routed through `/ai-fde/api/ontology/typemapping/` by `server/services/ontology-gotham-type-mapping.ts`. The same handlers also answer under `/ontology-metadata/api/ontology/typemapping/`, the base used by the authoring client.

The local ontology catalog supplies object and property mappings under `gotham://object/<apiName>` and `gotham://property/<objectApiName>/<propertyApiName>`. `getGothamObjectTypes/{ontologyRid}` returns `gothamObjectTypesAvailable`, each with `displayName`, `gothamMapping.uri`, and its object type rid. `getGothamPropertyTypes/{ontologyRid}` returns `gothamPropertyTypesAvailable2` with `sharedPropertyTypeModification.gothamMapping.uri` and property rid. New ontology types appear automatically. Other ontology rids have no local mapping catalog.

`loadGothamTypeInstallationStatuses/{ontologyRid}` takes `{objectTypeUris, propertyTypeUris}` and returns URI-keyed `objectTypeStatuses` and `propertyTypeStatuses`, normalized to lowercase. Known local types are staged; unknown ones are not found. `checkTranslationEligibility` compares requested URIs to the catalog and stores approvals in the existing Postgres KV store by ontology rid, which subsequent status loads expose as `usageRestriction`. This is a local mapping catalog, not a remote installation service.
