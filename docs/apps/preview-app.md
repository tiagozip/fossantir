# preview-app

`/workspace/preview-app/<rid>` previews a blobster file: an image, pdf, video, audio clip, html page, text or code file. the bare `/workspace/preview-app` route stays empty by design, because the client router (`59dae441...js`) only mounts `/:rid+`.

## client contract

- the renderer comes from the rid type. `ri.blobster.main.<type>.<id>` with type `image`, `pdf`, `video`, `audio`, `html`, `code` or `configuration`, `document` or `text`, and `log` picks a renderer. any other type, or a rid outside blobster, shows the unknown file state.
- the renderer loads `GET /blobster/api/salt/<rid>` as the file url and `GET /blobster/api/salt/<rid>/token` for the download button.
- the header loads the resource through Compass, so the rid must be a Compass resource.
- the Compass upload fallback in `server/services/compass-extras.ts` posts any file to `/blobster/api/salt?filename=<name>&parent=<folder rid>` with the bytes as the body. `/blobster/api/foundry` takes the same query for csv and tsv files.

## server side

`server/services/blobster.ts` now handles a `POST /salt` without a `rid` query, and a `POST /foundry` with a `parent` query, as a file upload. it picks the blobster type from the file extension (`png` to `image`, `pdf` to `pdf`, `txt` and `csv` to `log`, `md` to `document`, `json` to `code`, anything unknown to `file`), stores the bytes with `putBlob`, and registers a Compass resource of type `blobster-file` under the parent. the graphql gateway opens `blobster-file` resources at `/workspace/preview-app/<rid>`. `GET /salt/<rid>/token` falls back to the stored bytes when the rid has no salt JSON document. a `POST /salt` with a `rid` query still creates a Blacksmith document as before.

## checks

- `server/services/blobster.test.ts` uploads a png through `/salt`, checks the typed rid and the `blobster-file` resource, and reads the bytes back through `/token`.
- a headless chromium check on 2026-11-26 uploaded a 1x1 png to the home folder and opened `/workspace/preview-app/<rid>`. the page showed the `Home / dot.png` header with Download and Share, and the image loaded from `/blobster/api/salt/<rid>` with a natural width of 1. there was no console error and no `[stub]` call.

## gaps

- only the image renderer was checked in the browser.
- a `POST /foundry` without a parent still returns an untyped `ri.blobster.main.blob.*` rid held in memory only.
