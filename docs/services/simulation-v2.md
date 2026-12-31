# Simulation V2

`SimulationV2Service` is implemented under `/ai-fde/api/simulation/v2` with persisted batch requests and results. Starting a batch records the full request, derives summaries, execution graphs, and Foundry mappings from its simulations, accepts computation results, and supports cancellation. The response shapes are inferred from the shipped Vertex client because no captured response is available.
