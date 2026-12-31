# Pipeline proposals

`PipelineProposalServiceV2` is served through `/ai-fde/api/pipelines-v2`. Proposals are persisted with their pipeline in the Eddie postgres KV state. Listing and bulk lookup filter the stored proposals; close, reopen, review, reset and merge update proposal state and append events. The three review versions share the same persisted review model because their exact response bodies are not captured.
