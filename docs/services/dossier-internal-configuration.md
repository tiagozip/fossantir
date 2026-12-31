# DossierInternalConfigurationService

GET and POST `/ai-fde/api/internal-config/namespace/{namespaceRid}` read and replace a namespaced configuration using the existing PostgreSQL kv helpers. The bundle reads `.config` and writes `{config: ...}`; configurations are JSON objects and separate namespace RIDs are isolated. Missing configuration reads as an empty object; invalid writes return 400 without altering saved state. No additional table or captured body is needed. The test writes two configurations and reads them back independently.
