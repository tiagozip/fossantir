# judy

`judyApi` maps to `/judy/api` in `docs/reference/endpoints.json`.

re-checked against the full 141,561-file corpus: the only `judy` hits in JavaScript bundles are the `judyApi` base url in the captured workspace shells, first-name/song lists in `dd5d5b175689e14ad831c4af48ac4564870ffd896aa08944fb09599d06331b03.js`, and base64 substrings in `8584e23f7020d339b57f6c3ddd7280da77b69f2708433d42aee50878e8a65f0b.js` and `0b0d69659171261c1800ba36b76b78f2ece87ef84c4bda8631cf9da3848891d0.js`. no client code builds a request against `/judy/api`. extracting Conjure service tuples found no Judy service contract. there are no captured judy responses. no client request paths or response types could be established from the supplied corpus.

`server/services/judy.ts` registers the prefix and returns HTTP 404 with `{"errorCode":"NOT_FOUND","errorName":"Judy:EndpointNotFound"}` for requests under it. this is a local error convention, not a recovered Foundry error name. unrelated paths return `undefined`.

this is an explicit unsupported-service boundary, not a working Judy implementation. it prevents the generic successful `{}` stub from concealing missing support. no collection paths, write handlers, or store-backed resources were invented. a recovered client contract is needed before implementing those operations.

re-verified live: with an authenticated session, `GET /judy/api`, `POST /judy/api/anything` and `GET /judy/api/a/b/c` all return HTTP 404 with the documented body, while the lookalike prefix `/judy/apix` is not claimed by the module and falls through to the generic `{}` stub. biome passed and `server/test/judy.test.ts` passes.

`server/test/judy.test.ts` pins the 404 body and checks that lookalike prefixes such as `/judy/apix` are not handled.
