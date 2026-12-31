# developer-branching

`/workspace/developer-branching` renders the Global Branching landing page against `server/services/graphql-gateway.ts` and `server/services/branches.ts`.

## browser check

A fresh-database sweep (`scripts/shells/sweep.cjs`) reports 0 chunk 404s, 0 console errors, 0 stubs and 0 failed requests. A Playwright check created a branch and proposal through the GraphQL mutations and confirmed `sweep-flight-update` and `Sweep flight schema review` appear on the home page, and the proposal appears in the Proposals list. The records are persisted in Postgres, not seeded into the UI.

The three optional shell chrome chunks that previously 503'd on the upstream tenant are aliased in `server/lib/developer-branching-chunks.ts` from compatible `application-portal-app` bundles in `bundles/frontend/`. The alias rewrites the donor's jsonp global to `foundryChangeManagementAppJsonpFunction`, which is the global the Global Branching runtime (`3a99a7cd…`) really uses. An earlier version wrote `foundryDeveloperBranchingAppJsonpFunction`, so the chunks loaded but never registered and webpack raised 5 `ChunkLoadError` console errors for 6035 and 92582.

- chunk 6035 (`5cbbaa5769c6c4b8ae1f1561cdc84e8f5706256413f4a182ba7f49fad056a78a.js`) -> `8a54e835079f3bd50034b15581101b1dccbe4e10650aa97b6881f0b63cf0274b.js`
- chunk 96855 (`5024968168cdfba05f0ad0ecf1acbaca38cb54d728e648ad7a29422e6bf4d772.js`) -> `6c3892331bfa1f8849ea5f55db2d3f40221963902f35604ad9dd6a3cfffc9ada.js`
- chunk 92582 (`2dc68f2b5b897e3455501f6dc76023b9d66b22d68ef459cbfec4e836ba7134c9.js`) -> `3af6905e5a433dd3c56ebf6d7b40a0d397311877b77568f2bec58d65ec9a5ccc.js`

## backend coverage

The home query uses `globalBranchesV2` and `globalProposals` from `server/services/graphql-gateway.ts`, backed by the Postgres `global-branches` store in `server/services/branches.ts`. The lists support creator and status filters, pagination and creation-time ordering. `createGlobalBranchV3` and `createGlobalProposalV2` create the records, and proposals are currently visible only to their creator. Proposal creation is restricted to the branch creator; branch and proposal closing, deployment and cross-user sharing are not implemented in this GraphQL store. `server/test/developer-branching-graphql.test.ts` covers creation, filtering, pagination and user isolation.

The separate `server/services/branch.ts` REST store covers:

- branch create, rename, open and close
- proposal create, update, close and deploy
- branch resource listing
- dependency graph and deployment history
- markings and role grants
- dropdown search and branch lookups by resource

`server/test/branch-service.test.ts` exercises these handlers.
