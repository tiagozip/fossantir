# admin dashboard

`server/services/admin.ts` serves a self-contained operator dashboard at prefix `/fossantir/admin`. it is a fossantir value-add, not a foundry port, so nothing here touches foundry's own routes.

## endpoints

- `GET /fossantir/admin` returns the html page (inline css and js, no external requests, dark theme). it fetches the four json endpoints below and refreshes every 5 seconds.
- `GET /fossantir/admin/api/overview` returns `{ datasets, resources, users, principals, files, servicesLoaded, bundles, uptimeSeconds }`. `users` counts principals of type user, `principals` counts users and groups. `bundles` is the number of files in `bundles/frontend/` (0 if not unpacked). `servicesLoaded` comes from the router.
- `GET /fossantir/admin/api/datasets` returns one row per dataset resource: `rid, name, parent, branches, transactions, files, sizeBytes, columns, createdAt, updatedAt`, derived from the store arrays at request time, so datasets added by ingest or connectors show up.
- `GET /fossantir/admin/api/users` returns `store.principals` as is.
- `GET /fossantir/admin/api/services` returns `{ name, prefix, loaded }` for every non-underscore `.ts` file in `server/services/`. `loaded` is false when the module fails to import or has no valid `Service` default export.

## notes

- all endpoints are read only and GET only. other methods fall through to the stub.
- the page escapes every value before inserting it into the dom.
- `/fossantir/admin` and its json endpoints require an admin session or admin bearer token, enforced both in `ADMIN_PATHS` in `server/index.ts` and in `server/services/admin.ts`. non-admins receive 403.
- operator endpoints `/fossantir/metrics`, `/fossantir/api/metrics`, `/fossantir/api/health-detail`, `/fossantir/api/audit-log`, `/fossantir/api/query-log`, `/fossantir/api/connectors`, `/fossantir/api/seed` and `PUT /fossantir/api/settings` also require an admin session or admin bearer token.
