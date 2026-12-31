# UserContainerHttpProxyService

`server/services/user-container-http-proxy.ts` handles `/foundry-container-service/api/deployments/{deploymentRid}/user-container-proxy/*` for deployments in the existing code workspace deployment store.

- `GET /used-ports` reads the local runtime targets registered for the deployment in PostgreSQL kv namespace `user-container-http-proxy-targets`. It returns `{usedPorts:[{port}], suggestedFreePort:{port}}`; the bundle only reads `suggestedFreePort.port`, so we pick the first free port at or above 50000.
- `POST /proxy` accepts the bundle's `{port,path,method,headers,requestBody,tokenType}` request, forwards it to the registered loopback target for that port, and returns `{statusCode,headers,responseBody}`. The deployment must be `RUNNING`, the port must be registered, and the target URL must be an HTTP(S) loopback URL on that same port. Host, cookie, authorization, forwarding and hop-by-hop headers are dropped.

The extractor explicitly maps this service to `foundryContainerServiceApi`, matching the bundle's `fetchClient` call. Missing deployments use the same `Compass:NotFound` error as the neighboring deployment service, distinct from a generic unknown route; tests cover both missing-deployment operations, changed forwarded input and changed port registration.

No container runtime registers targets automatically yet. `server/test/user-container-http-proxy.test.ts` stores a target for a real local Bun server, checks the reported ports, forwards a POST body and response through the proxy, and rejects unregistered ports and unknown deployments. Regression assertions also reject paths escaping the registered origin, CR/LF in paths, and forwarding while the deployment is stopped. A second deployment cannot see or use the first deployment's registered port.
