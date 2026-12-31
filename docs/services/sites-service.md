# sites service

`server/services/sites-service.ts`, prefix `/sites-service/api` (`sitesServiceApi` in `docs/reference/endpoints.json`). backs published static sites. the state is a module-level `Map` of sites that starts empty.

## where the client calls it

the bundles have no call site for this service. searching `bundles/frontend` for `sitesServiceApi`, `sites-service`, `SitesService`, `getSite`, `listSites`, `getDeployment` and `/sites` finds no bridge call and no sites path. the only `sites-service` strings are permission keys (`sites-service:patch-frame-ancestors`) in the request-permission labels of the compass and hubble bundles. so the shapes below are inferred from the conjure error and paging conventions the other services use, not copied from a client contract. when a screen that calls a sites endpoint turns up, check these paths against it.

## endpoints

all paths are relative to `/sites-service/api`. invalid methods and unknown paths return a `404 Default:NotFound` error.

- `GET /sites-service/api/sites` lists sites as `{values, nextPageToken: null}`.
- `POST /sites-service/api/sites` creates a site. expected shape is `{ name, description }`. returns the site.
- `GET /sites-service/api/sites/{siteRid}` returns the site. `404 Default:NotFound` for an unknown rid.
- `GET /sites-service/api/sites/{siteRid}/deployments` returns `{values: [], nextPageToken: null}` for any valid rid. returns `404 Default:NotFound` for an unknown rid.

errors use the conjure shape: `{errorCode, errorName, errorInstanceId, parameters}`. the not-found body carries `parameters.rid` when appropriate.

## site shape

```json
{
  "rid": "ri.sites.main.site.<id>",
  "name": "string",
  "createdBy": "user id",
  "createdAt": "ISO timestamp",
  "updatedAt": "ISO timestamp",
  "description": "optional string"
}
```

## checked

`PORT=5298 bun run server/index.ts` logs `services: 53` with no `[router] skip` line for this file. curl returned `{"values":[],"nextPageToken":null}` for the list, `404 Default:NotFound` for an unknown site, the empty page for deployments of an unknown site, the `{}` stub for an unknown sub-route, and the stub for a POST to the list. `biome lint` reports no findings, and `biome format --indent-style=space --line-width=140` passes.
