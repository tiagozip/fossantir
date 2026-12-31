# ApplicationMetadataService

Workspace metadata and commands use the captured catalog as seed data, then apply persisted organization application settings and the existing application access rules. Metadata routes use the request domain rather than the captured host. Commands-by-id returns matching commands from accessible applications only. The contract test disables applications and verifies both metadata shapes and both command operations change accordingly.
