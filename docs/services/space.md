# Space service

The `/ai-fde/api/space` endpoints persist space records in PostgreSQL using the shared key-value store. They support creation, pagination, organization ownership lookup, domains, markings, visibility, privileged domain lookup, and deletion registration. Legacy and public spaces are seeded on first access. `removeMarkings` clears all markings; the legacy marking operation recomputes their union across non-public spaces. The response shapes and these local semantics are inferred; deletion registration records intent and does not delete resources. Space markings are not yet connected to resource access enforcement.

The ID-scoped contract test checks the first domain separately from the full list, reads the override flag, and verifies that setting duplicate markings stores just one before removal.
