# blueprint apps

fossantir features that foundry has no screen for live in small react apps built on `@blueprintjs/core` 6, the same component library the foundry client uses. they run inside the real workspace chrome, so the sidebar, top bar and theme come from foundry and only the main content is ours.

## apps

- `/workspace/fossantir-connections`: manage connections (clickhouse, postgres, sqlite, duckdb, files), test them, browse tables, show columns and register tables as datasets. backed by `/fossantir/api/connections`, see `server/services/fossantir-connections.ts`.
- `/workspace/fossantir-access`: reset a user's password, sign them out everywhere, manage their passkeys, edit sign-in methods including every oidc option, and list active sessions. backed by `/fossantir/api/admin`, see `server/services/fossantir-admin.ts`.

the login, passkey, expired, signed-out and error pages use the same library but are not workspace apps, see the login pages section of `docs/self-hosting/auth.md`. users, groups, roles, the admin flag, api tokens and the basic provider list use foundry's native Settings and Control Panel screens, see `docs/self-hosting/auth.md`.

## how they are mounted

- `web/<name>.tsx` is the source of one app. `web/shared.tsx` holds the api helper, the `useLoad` hook, the page header and `mountApp`.
- `server/lib/webapps.ts` bundles an app with `Bun.build` on its first request and keeps the result in memory. there is no build step to run and nothing generated is committed. restart the server after editing `web/`.
- `GET /fossantir-app/<name>.js` serves the bundle. a request for `/workspace/fossantir-<name>` returns the notifications shell with that script appended, because the shell supplies the sidebar and top bar.
- `mountApp` waits for `[class*="shell-application__main-content__"]`, hides it and inserts `#fossantir-app` next to it, so foundry's own React tree is never modified.
- `patches/admin-link.js` adds the Admin entry, which opens the control panel enrollment home, to the global sidebar for admins. `patches/non-admin.js` covers everyone else. Connections and Access are not in the global sidebar, they live in the control panel, see below. the server also refuses these paths for non-admins in `ADMIN_PATHS`.

## inside the control panel

`patches/control-panel-sections.js` is injected by `server/index.ts` for admins on the control panel shell only. it clones a native sidebar item and group header into a "fossantir" group with Connections and Access, between the main section and Favorite settings. the control panel's sidebar is compiled into the bundle, so the group is added to the DOM and re-added by a MutationObserver after React re-renders.

clicking an item calls `history.pushState` with `?fossantir=connections` or `?fossantir=access`, hides `control-panel-shell__settings-content` and inserts an iframe of `/workspace/fossantir-<name>?embedded=1` next to it. the URL query is the only state: `reconcile()` runs on `pushState`, `replaceState`, `popstate` and DOM mutations, so reload and back/forward restore the selection, and clicking any native item (which pushes a URL without the query) removes the iframe and shows the native content again. the selected class moves from the native item to ours while an app is active.

with `?embedded=1`, `mountApp` makes `#fossantir-app` a fixed full-viewport layer above the shell, so the iframe shows only our page. portals get a higher z-index so dialogs and toasts stay on top. opening a `/workspace/fossantir-*` url directly, without `embedded=1`, redirects to the matching control panel section, so admin pages only show inside the control panel. the iframe reads the same `foundry:color-theme` from local storage, so light and dark match the panel.

## theme

the root gets `bp6-dark` when the body has it or when `foundry:color-theme` is `dark`, or `system` with a dark system theme. portals (dialogs, toasts) get the same class through `PortalProvider`, so overlays match.

## adding an app

add `web/<name>.tsx` that ends with `mountApp(App)`, list the name in `webApps` in `server/lib/webapps.ts` and add an entry to `SECTIONS` in `patches/control-panel-sections.js`. add the path to `ADMIN_PATHS` in `server/index.ts` if only admins may open it.
