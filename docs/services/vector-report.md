# ReportService (Vector widgets)

The Vector report widget client calls `POST /report/{workbookRid}/{parentBranch}/{logicNodeId}` with a report RID string and `POST /report/preview` with `{widgetState,parameters:{parameters}}`. Both `/vector/api` and `/ai-fde/api` expose these operations using `server/services/vector.ts` and its existing workbook/node store.

Creation validates the node and builds `{widgetState,parameters:[]}` with version 1.0.0, workbook RID, branch, node ID, table ID and dataset provenance. Preview reads the current node build output. Manual-entry and imported dataset nodes render an escaped SVG table with up to twelve rows, wrapped as `{status:"FINISHED",preview:{rowCount},visualizations:[{type:"base64Svg",base64Svg}]}`. Unsupported outputs return FAILED, not a fabricated visualization. Requests enforce workbook visibility; dataset visibility is enforced by the existing build-output handler.

The service path, wrapper, widget version and visualization union are inferred from the client bridge and Vector report plugin. No captured body exists. This provides a local tabular visualization, not execution of arbitrary Python charts, and parameter evaluation is not implemented. `server/test/ops-137-vector-report.test.ts` changes a node after creating a widget and verifies the new preview and escaped content. Traces show PostgreSQL reads and shared Vector state.
