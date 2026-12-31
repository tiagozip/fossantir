# foundry-inference-app

`/workspace/foundry-inference-app` (Sensitive Data Scanner) boots and renders against `/foundry-inference/api` and the graphql gateway. the backend is `server/services/foundry-inference.ts`; see `docs/services/foundry-inference.md`.

the home, one-time list, recurring list and create pages render, as does the scan detail page `/scan/<triggerQueryRid>`, which pulls its configuration, resources, match conditions, match actions, per-resource results table, summary chart and post-scan actions from the `inferenceScan` graphql resolver in `server/services/graphql-gateway.ts`.
