# AI FDE namespaces

`GET /ai-fde/api/namespaces` exposes the existing executable Fusion function registry as `{namespaces,enabledExperimental}`. This is the `NamespacesService.listNamespaces` shape consumed by the Fusion explorer, inferred from the client bundles; no captured response exists.

The operation reads the `fusion/enabled-experimental` postgres KV setting on every request. Operators can set that list through the existing KV helper; absent configuration disables all experiments. The core function definitions are shared with `/fusion/api/namespaces`, not duplicated. `server/test/ai-fde-namespaces.test.ts` checks the SUM signature and changing persisted experimental configuration; the tracer reports postgres work.
