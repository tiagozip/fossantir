# OpenAPI generation

`POST /ai-fde/api/openapi/generate` emits an OpenAPI 3.0.3 JSON document as octet-stream bytes. It reads persisted object types and generates list paths and component schemas from their property names and types; an optional `objectTypeRids` array selects types. The client exposes the binary response but the corpus has no request call site or captured body, so the filter and the generated subset are local conventions. Links, actions, queries, interface types and detailed error schemas are not generated yet.
