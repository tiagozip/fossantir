# api gateway

`server/services/api-gateway.ts`, prefix `/api`, covers the `apiGateway` entry in `docs/reference/endpoints.json`.

The public platform API surface is large, but the extracted bundles only call a small subset through this endpoint today:

- `POST /v2/models?preview=true` creates a lightweight model resource and returns `{rid, name, type, parentFolderRid, createdAt, createdBy}`. If `parentFolderRid` is supplied, a Compass web-link resource is created so the new RID resolves in the resource tree.
- `POST /v2/models/modelStudios?preview=true` creates the same lightweight resource with `type: "model-studio"`.
- `GET /v2/models/{rid}` reads resources created through the two create calls, or returns `ApiGateway:ModelNotFound`.
- `GET /v2/connectivity/connections/{rid}/getConfiguration` returns the stored fossantir connection config and secret reference for function preview source resolution, or `ApiGateway:ConnectionNotFound`.
- `POST /v2/models/liveDeployments/{liveDeploymentRid}/transformJson?preview=true` accepts the model playground's `{input: ...}` payload and returns it under `output` with `status: "SUCCEEDED"`.
- `GET /v2/models/liveDeployments` lists deployments that have handled a transform request.

The handler deliberately leaves unknown `/api` paths to the normal server fallback instead of pretending the whole public platform API is implemented. The implemented shapes were inferred from the `apiGateway` calls in the bundled AI FDE and model app chunks.
