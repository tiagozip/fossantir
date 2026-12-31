# Training app

Route: `/workspace/training`

Status (2026-11-23): renders with the captured shell and does not hit any stubbed REST endpoints in fossantir.

## How it was verified

Headless Playwright against a local server (PORT=6348) logged in via `POST /login/password` and opened `/workspace/training`.

Observed:
- no page errors
- no new `[stub]` lines in the server log
- GraphQL bulk queries completed (`CustomerDataSupportedQuery`, `WorkspaceSidebarQuery`, `ShellSidebarQuery`, `SidebarWithPanelQuery`, `OverviewPageQuery`, `SelectWalkthroughsForAppQuery`)

Notes:
- the browser logged `GraphQL subscriptions are not supported over HTTP/1`, which is expected because fossantir does not provide a websocket transport for GraphQL subscriptions.
