# hosted-apps

`server/services/hosted-apps.ts` hosts static custom apps under `/fossantir/apps`. It is a fossantir route, not a pltcorp one, and no bundle calls it. Files and app state live in the postgres kv table.

## Routes

- `PUT /fossantir/apps/api/{app}` is admin only, because a hosted app's html and scripts run on the instance origin with the viewer's session. Other users get 403 `HostedApps:AdminRequired`. It takes `{files: [{path, contentBase64}]}` and replaces the whole app. The name is lowercase letters, digits and dashes. Paths may not contain `..`, a file is capped at 2 MB of base64, and `index.html` is required. It returns `{name, url, files, updatedAt, updatedBy}`.
- `GET /fossantir/apps/api` lists deployed apps, `GET /fossantir/apps/api/{app}` returns one.
- `GET /fossantir/apps/{app}/{path}` serves a file with a content type from its extension. `/fossantir/apps/{app}` redirects to the trailing slash, which serves `index.html`.
- `GET /fossantir/apps/api/{app}/state` lists up to 500 state entries as `{data: [{key, updatedAt, value}]}`, newest first.
- `GET`, `PUT` and `DELETE /fossantir/apps/api/{app}/state/{key}` read, write (`{value}`, capped at 200 kB of JSON) and delete one entry. State is only accepted for a deployed app.

Errors use the conjure error shape with names such as `HostedApps:MissingIndex`, `HostedApps:InvalidPath` and `HostedApps:KeyNotFound`.

## Storage

The app is one kv row in namespace `hosted-apps`. State rows use namespace `hosted-app-state:{app}`.

## Gaps

Only admins deploy or overwrite apps. Every signed-in user can read every app and all of its state, and write state. There is no per-app permission yet. `scripts/apps/deploy-hosted.ts` is the only client.
