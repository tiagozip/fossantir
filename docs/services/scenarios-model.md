# ScenariosModelService

`POST /opus-server/api/scenario-model/metadata` resolves a `modelGraph` locator against the saved Vertex graph definitions. The client visits the result union and renders `success.domains` by domain `id` and `name`. Local graph definitions can declare these domains directly; missing graphs give `failed` rather than a successful empty result. Graph rids are immutable; local lookups don't consult an external version registry.

creating a model graph claims its rid for the caller's organization, and the metadata lookup is refused for anyone outside it.
