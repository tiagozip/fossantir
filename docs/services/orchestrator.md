# orchestrator

`orchestratorApi` maps to `/orchestrator/api` in `docs/reference/endpoints.json`. the service implements the `OrchestratorExecutionService` HTTP contract recovered from the client bundles `bundles/frontend/00fc584c...js` and `bundles/frontend/a9b1b923...js` (the `e_D`/`mN` bridge classes). it backs a headless agent-process ledger that the ai-fde session-updates code reads through a `getProcessState`/`getProcessEvents` loop keyed on a `consistencyKey`/`sequenceNumber` version and an `afterSequence` cursor.

## endpoints

all paths are under `/orchestrator/api`:

- `POST /execution/execute` — creates a process, returns `{ processExecutionId, consistencyKey }`. the `processExecutionId` is `ri.agent-engine..session.<uuid>`.
- `PUT /execution/state` — `{ processExecutionId, consistencyKey }`; returns a Conjure union `{ type: "upToDate", upToDate: { consistencyKey, state } }` where `state.phase` is a union (`running` initially, `cancelled`/`completed`/`failed` after transitions).
- `PUT /execution/events` — `{ processExecutionId, consistencyKey, afterSequence, limit }`; returns `{ type: "upToDate", upToDate: { events, consistencyKey, lastReadEventNumber } }`, each event `{ event: { type, ... }, sequenceNumber }`. the client loops while `events.length === 1000`, advancing its `serverVersion` to the returned `consistencyKey` and its cursor to `lastReadEventNumber`.
- `POST /execution/signals` — `{ completedSignals: [{ processExecutionId, signalId, payload: { json } }] }`; appends a `taskCompleted` event per signal and returns `{}`.
- `PUT /execution/result` — `{ processExecutionId }`; returns `{ type: "upToDate", upToDate: { result } }`.
- `PUT /execution/{processExecutionId}/cancel` — transitions the phase to `cancelled`, emits `cancelConfirmed`.
- `POST /execution/{processExecutionId}/rerun` — resets the ledger, emits `sessionCreated`.

## shapes

the `getProcessState`/`getProcessEvents` results are a Conjure union whose `type` is `upToDate`; the client maps `upToDate`/`behind`/`unknown` via visitors (`e_y`, `e_I`) and treats `behind`/`unknown` as "no events yet". the phase union is `{ type, [type]: payload }` for `accepted`, `awaitingInitialization`, `starting`, `running`, `awaitingRetry`, `suspending`, `suspended`, `yielding`, `cancelling`, `completed`, `failed`, `cancelled`, `unknown`. the read loop retries on `Default:Conflict` until the ledger reaches the requested `sequenceNumber`, so `getProcessState` returns that error (HTTP 409 `CONFLICT`) while the process version is behind the required sequence. missing processes return 404 `OrchestratorService:ProcessExecutionNotFound`; unknown paths return 404 `OrchestratorService:EndpointNotFound`.

`taskCompleted.data` is an agent-engine event union whose `type` the client filters through the `e_N` set (`sessionCreated`, `sessionEventHandled`, `sessionEffectHandled`, `contextItemEventHandled`, `contextItemEffectHandled`, `eventEnqueued`, `sessionEvent`, `contextItemEvent`). the implementation emits `sessionEventHandled` for completed signals.

## state

the ledger is an in-memory `Map<processExecutionId, Process>` (no shared-store rows); it is ephemeral per server and re-created lazily on first read or via `execute`. this matches an execution service whose processes live only for a live session, and avoids inventing collection routes. the exact `execute`/`rerun`/`cancel`/`getResult` request bodies are `unknown` in the client and are not consumed by the read loop, so the handlers accept any JSON body and keep the ledger self-consistent.

further porting toward the real agent-engine event protocol (emitting `sessionEvent`/`contextItemEvent` ledger entries that the snapshot applies) needs the agent-engine runtime itself, which is out of scope here.
