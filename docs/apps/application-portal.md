# application portal

the Applications Portal is the `application-portal-app` route at `/workspace/apps`, served from `server/shells/apps.html`.

## status

`server/shells/apps.html` declares `<base href="/workspace/apps/">`, which React Router v6 reads via `document.getElementsByTagName("base")[0]` to set `basename="/workspace/apps/"`. visiting `/workspace/apps` without a trailing slash previously did not match that `basename`, leaving the main area empty with no failed requests or console errors.

`server/index.ts` now redirects `/workspace/apps` to `/workspace/apps/` with HTTP 302. with the full 141.5k bundle corpus in `bundles/frontend/`, `/workspace/apps/` loads lazy chunk `86996` (`4de9f09f83f6231214957e50ac017e0d040be33f7d4da2df9e728b5b9703c0a2.js`) and renders the Applications Portal ("Discover and launch operational applications", "Favorites", "Promoted", and "Discover" sections) with zero failed HTTP requests and zero console errors.

## endpoints covered

- `POST /graphql-gateway/api/bulk` resolves `WorkspaceSidebarQuery`, `ApplicationPortalHeaderQuery`, `ApplicationPortalContentQuery` and `PromotedResourcesQuery` for `ri.workspace..application.application-portal-app`.
- `PUT /apps-promotion/api/configuration` returns the portal configuration (`{ customTitle: null, customSubtitle: null }`).
