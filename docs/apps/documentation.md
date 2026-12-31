# documentation app

`/workspace/documentation` is listed by the captured page-environment data as a disabled route, and the corpus has no workspace shell or client entrypoint for it. there is no `documentation.html` in `server/shells/`, and no entry string such as `documentation-app` to build one from.

fossantir fills the route with its own web app, `web/documentation.tsx`, mounted on the notifications shell the same way the `/workspace/fossantir-*` apps are. `server/index.ts` maps the `documentation` segment to that web app, so every path under `/workspace/documentation/` gets the normal workspace header and sidebar with the app in the main area.

the app has three views:

- the default view and any path ending in `.md` render that file from the repo's `docs/` folder. `docs/README.md` is the index. relative `.md` links inside a page open in place and update the url, so `/workspace/documentation/guides/recon.md` is a stable link.
- `/workspace/documentation/release-notes` lists the release notes from `POST /documentation/api/v2/release-notes/pagination`. the `rosetta` service answers that route first with an empty page, so the view shows "No release notes yet." until fossantir has notes of its own.
- any other path, such as the `/workspace/documentation/product/...` links the linter and transforms error panels carry, shows a notice that pltcorp's product documentation is not shipped with fossantir.

the left panel lists every page under `docs/` grouped by folder, with a filter box. the backend calls are described in [documentation.md](../services/documentation.md).

a headless chromium check on 2026-11-26 logged in as a fresh admin, opened `/workspace/documentation/guides/recon.md` and saw the page tree and the rendered recon guide, with `GET /documentation/api/fossantir/docs`, `GET /documentation/api/fossantir/docs/page` and `GET /fossantir-app/documentation.js` all answering 200 and no console error from the app.
