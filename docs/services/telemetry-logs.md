# Telemetry logs

`POST /ai-fde/api/telemetry/logs` accepts `{logs: [object, ...]}` and writes through the existing Log Receiver persistent store, including caller identity and receipt time. The same operation is available under `/umm/api`, the client key found in the bundle, while the operation inventory assigns it to aiFdeApi. Successful ingestion returns 204. Entries are available to the existing log receiver and execution-history readers; the receiver retains its newest 1000 entries. The request envelope is inferred from the existing receiver; there is no matching captured response.
