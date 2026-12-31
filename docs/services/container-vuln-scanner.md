# container-vuln-scanner

prefix: `/container-vuln-scanner/api`, from `docs/reference/endpoints.json`.

no Conjure contract or captured responses for this service were found in the supplied frontend corpus. the key `containerVulnScannerApi` appears once, in the `requiredServices` list of an artifacts visibility rule in bundle `eefdc702401d…`, next to `approvalsApi` and `artifactsApi`. that is a gate, not a call. searches covered the endpoint key, service name, URL prefix, and Conjure service names containing vuln.

the module returns HTTP 404 with `errorCode: NOT_FOUND` and `errorName: ContainerVulnScannerService:EndpointNotFound` for unmatched requests under this prefix. this error name is a local convention, not a recovered Foundry type. no scan results or write operations are simulated.

this is an explicit unavailable-service handler, not a verified implementation of Foundry operations. browser verification requires a client contract that is absent from this corpus. the UI extension for this service (`container-governance`) fails to load because required chunks (like JS chunk 51668) are missing.
