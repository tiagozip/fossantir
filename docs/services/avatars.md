# avatars (/avatars/api)

service file: `server/services/avatars.ts`, storage and fetch rules in `server/lib/avatars.ts`, table `user_avatars` from migration `236_user_avatars.sql`.

## storage

one row per user: `image` (bytea), `content_type`, `hash` (sha256 of the stored bytes), `claim_url` (the last OIDC picture claim we saw) and `updated_at`. a user has an avatar when `image` is not null. removing an avatar clears the image and keeps the row, so `claim_url` survives and the next sign-in with the same claim does not fetch the picture again.

images are capped at 1 MB and must be png, jpeg, webp or gif. the type comes from the magic bytes, not from the request header. png files keep only the chunks needed to draw them, so `tEXt`, `iTXt`, `zTXt`, `eXIf` and `tIME` are dropped. jpeg files lose their APP1 to APP15 segments (Exif, XMP) and comments. webp and gif are stored as sent.

the server keeps a map of user id to hash in memory, loaded at boot and updated on every write. profile and person payloads read it to build `/avatars/api/users/<id>?v=<first 16 hex of the hash>`, or `null` when the user has no avatar.

## endpoints

- `GET /users/{id}` (or `me`) returns the image with `etag` set to the hash, `cache-control: private, max-age=300, must-revalidate`, `nosniff` and a sandbox CSP. `if-none-match` gets a 304. no avatar, or an id that is not a uuid, returns 404, so callers draw initials. rate limited on the `read` bucket.
- `PUT /users/me` takes the raw image bytes as the body. 400 for a wrong type or empty body, 413 when `content-length` is over 1 MB. only the user can set their own picture.
- `DELETE /users/{id}` removes the picture. users can remove their own and admins can remove anyone's.

writes use the `pgWrite` bucket. every route needs a session or bearer token, as with the rest of the API, and cookie writes need a same-origin request.

## OIDC picture claim

on every OIDC sign-in, `server/lib/login.ts` passes the `picture` claim to `syncPictureClaim`. GitHub-style OAuth2 providers send `avatar_url` instead, which is used when `picture` is missing. the call is not awaited, so a slow or broken picture never holds up sign-in. when the claim equals `claim_url` nothing is fetched. otherwise the server fetches it with these rules:

- https only, including after every redirect
- every address the host resolves to must be public, which rules out loopback, RFC 1918, link-local, CGNAT, multicast, ULA and IPv4-mapped private addresses. redirects are followed by hand, at most three, and each hop is checked again
- 5 second timeout over the whole fetch
- 1 MB cap, checked against `content-length` and again while streaming
- the response content type must be one of the four image types and must match the magic bytes

a failed fetch logs `[avatars] picture claim for <user>: <reason>` and leaves `claim_url` as it was, so the next sign-in tries again. the lookup and the connection are separate steps, so a host that changes its DNS answer between them could still reach a private address. i didn't close that gap.

## where pictures show up

- Foundry client: the account menu (`AccountEntryPopoverContentQuery`) and principal avatars read `imageUrl` on the GraphQL `User` from `server/services/graphql-gateway.ts`. `SmartProfilePicture` in people pickers and Compass reads `imageUrl` from the people profile (`POST /people/api/profile/get-profiles` and friends). both now point at the avatar url. `GET /people/api/profile/{id}/picture` serves the same image or a 404.
- Gotham: `PersonAvatar` in `web/gotham/ui.tsx` draws an `img` when the person has `avatar` and falls back to initials when it is missing or fails to load. `/gotham/api/users/*` adds `avatar` to every person. public share links never request avatars, because their people list is built without one and `PersonAvatar` ignores `avatar` in read-only mode.
- the app bar has an account button with the picture, linking to `/login/account`.
- `/login/account` has upload and remove buttons. the admin users table in `/workspace/fossantir-access` shows the picture and has a remove button.

## tests

`server/test/avatars.test.ts` covers type checks and metadata stripping, the private address list, fetch rules (http, private DNS answers, redirects to private hosts or http, oversized bodies, wrong and mismatched types), claim sync with an unchanged claim, and the HTTP routes for serving, ETag, auth, upload and removal. `server/test/avatars-browser.test.ts` loads Gotham in Chromium and checks the account button shows initials without an avatar and an `img` with one. `scripts/avatars/verify-foundry.ts <origin> <user> <password> [image] [screenshot]` uploads an image and lists avatar requests made by Compass.
