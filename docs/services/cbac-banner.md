# CBAC banners

`CbacBannerService` is served under `/multipass/api/cbac/banner`. `POST /markings` renders the selected marking IDs, `POST /resources` renders inherited resource markings, and `POST /resources/all` maps each `bannerRequests` key to a resource banner. `GET /user` and `GET /user/{userId}` render markings granted to the respective user; other-user lookup is restricted to administrators. Labels and grants are read from the existing persisted multipass marking store, while resource ancestry comes from Compass. Each banner includes `classificationString`, `markings`, `backgroundColors`, and `textColor`.

`server/test/cbac-banner.test.ts` covers all five Conjure paths, inherited resource markings, duplicate/unknown ID filtering, empty banners and grant revocation. A traced local run confirms PostgreSQL work for every operation. The operations inventory's unresolved status is stale; the registered base is `multipassApi`.
