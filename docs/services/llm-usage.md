# LLM usage attribution

The five `/language-model-service/api/llm/usage/...` POST operations read persisted `llm-usage` events, filter by enrollment/model/project/resource/user and date range, and bucket them by minute, hour or day. Results use the bundle-consumed `{usage:[{rid,timeseries:[{attributedTimestamp,data:{sum}}]}]}` shape. New optional attribution fields on `recordLlmUsage` let callers identify a project/resource explicitly; existing completion calls remain attributable to model and user and use the local enrollment. Token sums and successful/error request counts come from actual completion usage events, not generated samples, and `server/test/llm-usage.test.ts` asserts aggregation across both successful and failed events.

The contract test dispatches all five POST routes through the router and checks attribution filtering against the same persisted events.
