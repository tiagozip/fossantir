# training

`/workspace/training` is the Training app (`training-app`, asset group `foundry-frontend-training` 6.558.3). it is not model training. it is the onboarding hub that links to courses on learn.palantir.com, documentation and marketplace examples. model training lives in Model Studio, see `docs/todo.md` under ML.

## routes

- `/workspace/training`: overview with getting-started cards, six training tracks and external links.
- `/workspace/training/tracks/<id>`: one track. ids are `application-developer`, `frontend-osdk-developer`, `data-analyst`, `data-engineer`, `ai-engineer`, `data-scientist`. an unknown id renders "Could not find training track with id: <id>".

the track and course lists are hard coded in the app bundle (`8d6a1229...js`), so no backend serves them.

## backend calls

the shell is `server/shells/training.html`, served by the generic `/workspace/<app>` shell lookup in `server/index.ts` with no training-specific code. the app calls only:

- `GET /workspace/api/lifecycleStatusByApplication`
- `POST /documentation/api/v2/release-notes/pagination`
- `GET /aip-assist/api/chat/checkAvailability`
- `POST /graphql-gateway/api/bulk` with the shared shell queries, `SelectWalkthroughsForAppQuery` (returns `aipAssistWalkthroughs: []`) and, on track pages, `TrackExampleCardQuery`.

`TrackExampleCardQuery` is answered with `localStore: null`, so example cards show no walkthrough badge. the marketplace products behind the examples are not modelled. the course cards link out to learn.palantir.com and are not opened.

## verification

headless Playwright on port 6400 loaded the overview and all six track pages with no page error, console error or failed request other than aborted graphql requests on navigation, and the server logged no `[stub]` lines. `bun test server/test/training-shell.test.ts` checks the shell manifest and that its bundle files exist.
