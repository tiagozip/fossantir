# ImageService

`GET` and `POST /foundry-container-service/api/images` list and filter image metadata derived from visible, persisted code workspace configurations. The POST accepts image RIDs and/or image types; it does not create an image. `GET /images/{imageRid}/licenses` paginates distinct license metadata from those workspaces using `limit` and `pageToken`.

This is an inventory of configured local workspace images, not an external container registry. The image list wrapper is inferred; no captured API body was available. The router test adds workspace configurations, checks that image listing deduplicates them, checks batch filtering, and reads both pages of license metadata.
