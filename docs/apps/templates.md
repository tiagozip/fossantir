# templates

`/workspace/templates` bundles compass resources into versioned templates. the shell is `server/shells/templates.html`, built from the HAR capture `har/shells-new/templates.html` (entry manifests, preload links) on top of the code-templates chrome. the client is `e0111997...js`. the router basename is `/workspace/templates`.

## routes

| route | what it shows | state |
| --- | --- | --- |
| `/splash` | landing with recents and favorites | renders; empty because the shared recents queries are not templates specific |
| `/create` | pick a source folder, name, location and artifacts | works against `preview-create-v2` and `create-v2` |
| `/view/{templateRid}` | description, latest version, version list with changelog | works |
| `/view/versions/{templateRid}`, `/view/installations/{templateRid}` | version cards, installation table | works for real templates; unknown template rids now 404 instead of crashing the bundle |
| `/update?templateRid=` | new version from the live source folder | works against `preview-update-created` and `update-created-v2` |
| `/deploy?templateRid=` | deploy wizard (name and location, then inputs) | works for real templates |
| `/bulk-upgrade?templateRid=` | upgrade installations in the background | works |
| `/install/{instanceRid}`, `/sync`, `/upgrade` | installation status, sync, upgrade | works |

## what it calls

all calls go to `/foundry-templates/api/templates/...`, see [foundry-templates.md](../services/foundry-templates.md). compass `getResources` resolves template rids and source folders. user names come from `multipassService.getUsersByIds`.

a template rid is `ri.foundry-templates.main.template.<uuid>` with compass type `template`, a manifest rid is `ri.foundry-templates.main.template-manifest.<uuid>`. the graphql gateway reports templates as `TEMPLATE` resources linking to `/workspace/templates/view/{rid}`.

## shared noise

`/graphql-gateway/api/bulk` requests from the sidebar and `SplashTableQuery` and the `/notifications/ws/inbox` websocket fail on every workspace app, not only this one.

## tests

`server/test/templates.test.ts` checks the shell manifests against the bundle files and drives the handlers through create, update, recall, configure and delete.
