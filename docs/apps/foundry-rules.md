# foundry-rules

route: `/workspace/foundry-rules`. the app's webpack global is `foundryTaurusWorkspaceAppJsonpFunction` and its runtime is `34c4ac3e6a6f65c41a442e7b05a0151b581c3f44061d57687ff251e829ad58dd.js`.

## landing page

the bare route is the app's real landing page: the "Create a new Rule workflow" cards and the "Existing Rule Workflows", "Pending Installations" and "Old Workflows" tabs. the existing list comes from `ExistingWorkflowsListQuery` on `POST /graphql-gateway/api/bulk`, which runs `searchResources` with `servicesAndTypes: [{service: "taurus", type: "workflow"}]`. the gateway maps any `ri.taurus.` rid to that service and type, so a workflow shows up once it is in the compass resource list.

`server/services/taurus.ts` registers every row of `taurus_workflows` as a compass resource on start, and on `POST /taurus/api/workflow`, `PUT /taurus/api/workflow/{rid}` and `DELETE`. the client sends `displayName` and `parentFolderRid` in the create body, and those become the resource name and parent. a `PUT` without those fields preserves them in the stored workflow, so the listing survives a restart.

## missing chunks

seven chunks the shell loads were never captured: 28745, 53707, 54748, 57735, 66226, 86019 and 96855. they hold the workspace chrome (notifications, AIP Assist, application portal, favorites, walkthrough). `scripts/shell-chunks/build-chunks.cjs foundry-rules` rebuilds them from donor modules in other apps, using the hyperauto build family. every module lands in 28745, the chunk shared by all the groups, and the other six are empty pushes. `server/lib/shell-chunks.ts` serves them from `patches/foundry-rules/`.

## sweep

on a fresh database the sweep shows 0 chunk 404s, 0 console errors and no stubs, and the landing says "You don't have any Rule workflows yet". a 2026-11-27 browser check created `Late shipments smoke workflow` through `POST /taurus/api/workflow`, updated it without a name, restarted the server and confirmed that the landing lists it by name through `ExistingWorkflowsListQuery`. the subsequent sweep again had 0 chunk 404s, console errors, failed requests and stubs.

## not done

rule execution, the workflow editor at `/workspace/foundry-rules/workflow/{rid}` and installations were not checked in this pass.
