# Agent checks

`PUT /ai-fde/api/agent/checks/check` validates `agentFunction.definition` using the shared Logic graph checker and checks the agent's selected model against the configured catalog. `PUT /ai-fde/api/agent/checks/check-publishable` also requires exactly one `createAgent` transform. These checks neither run the agent nor publish it. The request follows the builder bundle; there is no captured response, and publishability details use the adjacent Logic service's result conventions. This is structural validation, not full group, ontology binding, or tool validation.
