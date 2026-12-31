# io-s3-proxy

`server/services/io-s3.ts` serves an s3 compatible api under `/io/s3/api`. the client bundle has no s3 contract, so the shapes follow the public s3 rest api. path style only: `/io/s3/api/{bucket}/{key}`.

## model

- a bucket is a dataset, addressed by rid or by resource name. a key is a dataset file path. the `branch` query parameter picks the branch and defaults to `master`.
- reads see the same view the data proxy builds: committed transactions on the branch from the latest snapshot, newest file per path.
- every write opens a transaction of type `UPDATE` on the branch, adds the file, and commits it in the same call. a write to a branch that does not exist creates it from `master`. reads and deletes on a missing branch return `NoSuchBucket`.
- delete removes the file rows for that key from the transactions of the branch. the key is gone from the branch view and from history on that branch.
- etags are the md5 of the content. multipart objects get the same content md5, not the `-N` form.

## covered operations

- ListObjectsV2 and v1 marker listing with `prefix`, `delimiter`, `max-keys` (capped at 1000), `continuation-token`, `start-after`, `encoding-type=url`. ListBuckets, HeadBucket, `?location` and `?uploads`.
- GetObject with `Range` (`a-b`, `a-`, `-n`, 416 `InvalidRange`), HeadObject, PutObject, DeleteObject, CopyObject through `x-amz-copy-source`, DeleteObjects with `Quiet`.
- multipart: CreateMultipartUpload, UploadPart, CompleteMultipartUpload (checks part order, part presence and etags), AbortMultipartUpload. uploads live in memory and are lost on restart.
- errors are s3 xml: `NoSuchKey`, `NoSuchBucket`, `NoSuchUpload`, `AccessDenied`, `SignatureDoesNotMatch`, `InvalidAccessKeyId`, `RequestTimeTooSkewed`, `InvalidRange`, `InvalidPart`, `InvalidPartOrder`, `BadDigest`, `MalformedXML`, `MethodNotAllowed`. HEAD errors carry no body.
- `Content-MD5` and a hex `x-amz-content-sha256` are checked against the body. `aws-chunked` bodies are decoded but the per chunk signatures are not verified, only the seed request signature.
- writes use the `pgWrite` rate limit bucket per user.

## auth

- SigV4 in the `Authorization` header or as presigned query parameters. region is not checked, service must be `s3`, clock skew is 15 minutes.
- access keys are derived from a stored credential. `server/lib/credentials.ts` holds a random master secret under scope `io-s3`. the access key id is `FSAK` plus 16 hex characters of the user id hash, the secret is the first 40 alphanumeric base64 characters of an hmac of the key id under the master, topped up from hmacs of `<key id>:<round>` when stripping `+`, `/` and `=` leaves fewer than 40. issued key ids map to a user under scope `io-s3-keys`.
- `POST /io/s3/api/_credentials` with a session or bearer token returns `{accessKeyId, secretAccessKey}` for the caller and is idempotent.
- a bearer token or session cookie also works instead of a signature.

## limits

`server/index.ts` rejects any `Authorization` header that is not `Bearer` with 401 before services run, and anonymous requests with 401, so header SigV4 and presigned urls only work end to end once that gate lets `/io/s3/api` through. the handler authenticates them itself. until then only bearer and session requests reach it through the running server, and the SigV4 tests call the handler directly. object metadata, versioning and acls are not implemented. there is no per dataset permission check beyond being authenticated.

tests: `server/test/io-s3-proxy.test.ts` signs requests by hand for put, list, ranged get, multipart, copy and delete, and checks 403 for bad signatures.
