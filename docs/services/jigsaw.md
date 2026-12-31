# jigsaw

`jigsawApi` maps to `/jigsaw/api` in `docs/reference/endpoints.json`.

this is a legacy service used for configuring custom homepages for organizations ("Jigsaw").

the frontend uses the `JigsawOrgConfigurationService` from the control panel (`@foundry/control-panel-app`), mapped to `/jigsaw/api/org-config/`. these endpoints allow enabling or disabling the custom homepage and setting its compass repository folder. 

the repository POST takes `{repositoryLocation, repositoryName}`, creates a code repository in that folder (named `Jigsaw - {organizationRid}` by default) and registers it. writes need an administrator of that organization, or one without an organization.

implemented endpoints:
- `GET /jigsaw/api/org-config/organizations/v2/{organizationRid}`
- `PUT /jigsaw/api/org-config/organizations/v2/{organizationRid}`
- `POST /jigsaw/api/org-config/organizations/v2/{organizationRid}/repository`
- `GET /jigsaw/api/org-config/organizations/v2/{organizationRid}/repository`
- `PUT /jigsaw/api/org-config/organizations/{organizationRid}` (v1 register)

`GET /jigsaw/api` returns an empty `{values: [], nextPageToken: null}` page. GET paths containing an unknown `ri.` identifier return 404 with `errorCode: NOT_FOUND` and `errorName: JigsawService:ResourceNotFound`. other requests fall through. v1 registration accepts a repository RID, persists it through the shared postgres kv map, and exposes it to v2 repository reads. v2 configuration and repository writes also persist across restarts.
