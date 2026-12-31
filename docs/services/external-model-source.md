# External model sources

The r17 routed run verifies both operations again and checks that deleting a model removes its external versions from search. The focused probe resolves both routes to `models`; successful traces show shared model-registry memory.

The r16 focused probe and traced tests verify both operations against the existing registry. Searching by external ID finds the registered external version and excludes a local version of the same model.

`POST /models/api/external/search` searches registered external model versions by model name or external ID and optionally filters by model type, base URL or egress policy. It uses the same model registry as `/model/{modelRid}/versionFromReference` and does not return credentials or connection configuration.

`GET /models/api/external/health/{modelRid}/{modelVersionRid}` checks that the version belongs to the requested model and reports local configuration status: `UNCONFIGURED` if the external ID or model type is missing, and `UNKNOWN` if configured but not probed. Neither endpoint contacts remote providers or validates credentials. The bundle supplies the request fields; no response was captured, so the response shapes are local contracts. The router contract test creates registered versions, filters discovery by policy and checks both configured and unconfigured health; traces show registry memory and input-dependent computation.

The routed test also verifies case-insensitive query matching, type filtering, and rejection of a version looked up under the wrong model.

The r15 routed trace reconfirms both operations against shared registry state. Search also checks that filtering by base URL does not expose it in the response. The extractor maps these operations to `models`.
