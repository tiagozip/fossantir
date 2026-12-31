# Export connector administration

`ExportConnectorAdministrationService` is served under `/ai-fde/api/connector-administration/v1`.

The configurable connector catalog is generated from the existing connector-kind registry, including each kind's input fields and the number of configured instances. Instance IDs use a PostgreSQL-backed sequence plus a UUID. Custom configuration validation parses the serialized configuration and checks required fields from the selected registered kind.

Migration import writes the external-system connector control-panel document through the shared application configuration store and puts exported secrets in the encrypted credential store. Export reads those stores and can filter the document's connectors by connector ID. Admin migration and catalog operations require an administrator. The router contract test names all five full Conjure paths, checks that importing a connector increases its catalog count, verifies the specific required URL validation error, and round-trips filtered configurations and secrets. Successful operation traces all include PostgreSQL work. Response shapes are inferred from the shipped client because no captured response exists.
