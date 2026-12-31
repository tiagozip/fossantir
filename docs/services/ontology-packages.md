# ontology packages

The five `OntologyPackageService` operations under `/ai-fde/api/ontology/packages` persist package ownership in PostgreSQL. Creating a package is idempotent for an ontology and Compass project pair. Ontology listing, batch lookup and owning-resource lookup filter the stored registry instead of returning fixed shapes.

Package entity listing reuses the ontology permission project's package membership store, so entity moves made by existing services are visible here. The inferred responses use `{packageRid}`, `{packages}` and `{entityRids}`; no captured response exists in this corpus.

`server/test/ontology-packages-operations.test.ts` verifies distinct owners and ontologies, idempotent creation, filtering, batch lookup and member reads.

Package reads leave out packages whose ontology or owning project the caller cannot view.
