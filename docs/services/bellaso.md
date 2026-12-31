# bellaso

`bellasoApi` (`/bellaso/api`) backs the Cipher app (`/workspace/cipher-app`, entrypoint `bellaso-app` in `foundry-frontend-pcl-bellaso-governance-batch`). it is three Conjure services: `CipherRegistryService`, `LicenseRegistryService` and `CipherEvaluationService`. state lives in postgres (`server/db/migrations/076_cipher.sql`: `cipher_channels`, `cipher_licenses`, `cipher_usage`) and the logic in [server/lib/cipher.ts](../../server/lib/cipher.ts); [server/services/bellaso.ts](../../server/services/bellaso.ts) only routes and maps errors.

channels and licenses are also compass resources (`cipher-channel`, `cipher-license`, rids `ri.bellaso.main.cipher-channel.<uuid>` and `ri.bellaso.main.cipher-license.<uuid>`), so they show up in folder listings, `compassService.getResource` and the graphql gateway (open url `/workspace/cipher-app/cipher-channel/<rid>`). a license lives in the same folder as its channel. names are unique per folder (`409 Bellaso:DuplicateName` with `parameters.name`), `.`, `..` and names with `/` are `400 Bellaso:IllegalName`.

### Covered endpoints

`CipherRegistryService`

- `POST /cipher-registry/createCipherChannelWithKeys`: body `{projectRid, cipherChannelName, cipherTextVersion, cipherChannelType, encryptionKey, decryptionKey}`. returns `{cipherChannel: {cipherChannelRid, cipherChannelName, cipherType, cipherTextVersion, isCompromised}}` (the old stub returned the rid at the top level, which the wizard does not read).
- `GET /cipher-registry/getCipherChannel?cipherChannelRid=`: returns the channel itself with no wrapper, because both channel screens store the response as `cipherChannel` and read `cipherChannelRid`, `cipherChannelName` and `cipherType` from it. 404 `Default:NotFound`.
- `GET /cipher-registry/getAllCipherLicensesForChannel`, `getCipherLicensesForChannel`, `getAccessibleCipherLicensesForChannel`: list of named licenses read from the channel's persisted licenses.
- `GET /cipher-registry/getEncrypter`, `getEncrypterByRid`, `getDecrypter`, `getDecrypterByRid`: resolve a persisted channel by the requested encrypter/decrypter rid and return its channel rid, cipher type and text version.
- `GET /cipher-registry/getEncrypterForCipherLicense`, `getDecrypterForCipherLicense`: resolve the persisted license and then its channel, so revoked or unknown licenses return 404.
- `POST /cipher-registry/markCipherChannelAsCompromised`, `DELETE /cipher-registry/deleteCipherChannel` (also removes licenses and their resources), `GET /cipher-registry/isChannelProbabilistic` (true only for `AES_GCM_SIV_V1`).

`LicenseRegistryService`

- `POST /license-registry/createCipherLicense`: body `{cipherLicenseName, cipherChannelRid, permits, licenseEditorsCanMoveBtwnProjects, expiration}`, returns the license rid as a json string.
- `GET /license-registry/getCipherLicense` (`{cipherLicenseRid, cipherChannelRid, permits, expiration}` directly from the `cipher_licenses` row), `getNamedCipherLicense` (`{cipherLicense: {cipherLicenseRid, cipherChannelRid, permits, expiration}, name, cipherType}`), `isValidCipherChannel`.
- `POST editCipherLicense` (permits and expiration), `revokeCipherLicense` (both 204).

`CipherEvaluationService`

- `POST bulkEncryptV2`, `bulkDecryptV2`, `GET getRateLimitsForChannel`, `GET getMyRequestCount` (204 when the user has no usage in the current window), `POST decryptSelections`.

### Shapes inferred from the client

- permits are tagged unions: `{type: "rateLimitedRequestPermit", rateLimitedRequestPermit: {requestType, rateLimit, rateLimitResetPeriod, allowedToBypassCheckpoint}}` (operational user), `transformsRequestPermit` (admin) and `highTrustRequestPermit` (data manager), each with `requestType` `ENCRYPT` or `DECRYPT`. `rateLimit: null` means unlimited. `rateLimitResetPeriod` is in seconds, default one day.
- keys: `aesGcmSivKeyV1` (32 bytes), `aesSivKeyV1` (64 bytes), each `{key, keyRetrievalMethod}`; `sha256KeyV1`/`sha512KeyV1` `{pepperSecret}` (at least 14 characters); `imageKeyV1`. `SINGLE_GLOBAL_KEY_ENCRYPTION_TYPE` keys must be base64 of the exact length; the two stretching methods derive the key from the passphrase with scrypt salted by the channel rid.
- `getRateLimitsForChannel` returns `{[licenseRid]: {type: "rateLimitCount", rateLimitCount: {remaining}} | {type: "rateLimitUnlimited", rateLimitUnlimited: {}}}`; an empty object means no access.

### Evaluation semantics

- encrypted values are `CIPHER::<channelRid>::<token>::CIPHER`, which matches the client's `CIPHER::ri.bellaso.main.cipher-channel.+::` renderer regex.
- `AES_GCM_SIV_V1` is probabilistic (random nonce, AES-256-GCM underneath); `AES_SIV_V1` is deterministic (synthetic iv from an HMAC of the plain text, AES-256-CTR) and authenticated on decrypt; `SHA_*` hash with HMAC and cannot be decrypted. real AES-SIV and GCM-SIV are not in node's crypto, so values are not interoperable with Foundry.
- a request needs a non-expired license on the channel with a `rateLimitedRequestPermit` for that request type whose limit is not exhausted. usage is counted per user and license in `cipher_usage`. compromised channels refuse everything. failures come back as `failedBulkEncryption` / `failedDecryption` with `reasonForFailure`.

### Not covered

- `IMAGE_SCRAMBLING_V1` channels can be created but encrypt and `decryptSelections` return a failure status for every selection.
- checkpoints are not enforced (`allowedToBypassCheckpoint` is stored only), and the encrypter/decrypter lookups use the channel rid as the component rid because the shipped contract exposes no separate component creation operation. The resource permission model still treats every persisted license as accessible.
- `decryptSelections` resolves each selection's `cipherChannelRid` (the bundle does not send a top-level channel), reads channel and license state, consumes permits per selection, and returns client-known failure reasons for missing/non-image channels, absent decryption keys and rate-limit exhaustion. `server/test/cipher-evaluation.test.ts` verifies selection evaluation and durable usage. The image itself is still returned unchanged: no local image scrambling algorithm or encrypted-image fixture exists, so this is verified license/state evaluation, not verified pixel decryption.
- checkpoints are not enforced (`allowedToBypassCheckpoint` is stored only), and the resource permission model (`userHasAccess` is derived from the resource existing).

### Registry verification

The r13 `server/test/cipher-registry.test.ts` invokes all six component lookups through the public router at `/bellaso/api`. It creates two channels with different cipher types and their licenses, verifies the selected channel metadata without leaking keys, and checks revoked-license and deleted-channel failures. All six successful lookups record PostgreSQL work. An r15 rerun again traced every successful lookup to `cipher_channels` or `cipher_licenses` PostgreSQL reads. The unresolved operation inventory is stale; these operations already use the existing cipher tables. The r17 verification reran all six lookups through the public router and traced PostgreSQL reads for every successful operation.

### Screens

the splash page (`/workspace/cipher-app`, redirected to `/splash`) renders with rebuilt chunks and lists channels and licenses through `SplashTableQuery` (resource types `CIPHER_CHANNEL` and `CIPHER_LICENSE`); creating either records a view for the creator. the channel and license pages still fall into the error boundary, and `ResourceTitleContainer` needs chunk 51416, which has no donor in the corpus. see [cipher-app.md](../apps/cipher-app.md).
