# ScenarioRunService

The `/opus-server/api/scenarios/v2/run` routes save and load scenario runs in the Vertex SQLite store. Result and debug requests execute and cache the model graph, including cycle detection and fork creation. `server/test/vertex-scenarios.test.ts` verifies creation, save, read, debug and result against a graph with dependent nodes. Configured model nodes currently produce fork snapshots rather than executing external models.
