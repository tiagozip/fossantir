# flow-capture

`/workspace/flow-capture` is listed in `disabledApplicationRoutes` in `docs/reference/endpoints.json`, but the repository includes a real workspace shell at `server/shells/flow-capture.html` with entrypoint `flow-capture`.

A focused headless Chromium sweep on 2026-11-22 used `scripts/shells/sweep.cjs` against a private server and empty postgres database. The route rendered the Flow Capture landing page with the text "Flow Capture", "Beta", "New Flow Capture", "Help" and "Capture workflows and generate documents". The sweep recorded zero console errors, zero page errors, zero failed requests, zero content-addressed chunk 404s and zero `[stub]` calls.

No Flow Capture-specific backend endpoint was contacted by the landing page during that sweep, so there is no app service coverage yet beyond the shell and static frontend assets.
