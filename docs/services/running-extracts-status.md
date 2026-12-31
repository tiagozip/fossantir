# RunningExtractsStatusService

`GET /magritte-coordinator/api/extract-status/agent/{agentId}/running-only` reads the coordinator's running extract records and filters them by the agent's assigned sources. It returns the client's `trackingInfo` and `statuses` shape; completed runs are excluded and unknown agents return 404. The local coordinator models active runs as `fetchingData` until completion. `server/test/running-extracts-status.test.ts` polls until run completion instead of sleeping a fixed 20ms, and traced execution records PostgreSQL and coordinator memory activity.


The router test assigns sources to different agents, blocks a local connector until released, and verifies the active status disappears after completion. The status read itself traces shared coordinator memory.

The list contains every run on the agent for admins and for the user who created the agent. Other users only see runs of sources they created.
