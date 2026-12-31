# LongPollingService

`GET /contour/api/long-poll/job/{jobId}/status` now reads the Contour computation job registry: existing submitted jobs return the `succeeded` union and unknown IDs return the `notFound` union. The union discriminants are from the client bundle; no matching response is captured. `server/test/contour-long-polling-service.test.ts` submits a real dataset computation, polls it and checks a missing ID. Both responses trace a read of the shared job registry.
