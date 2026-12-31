# Compute providers

`server/lib/compute/` runs jobs on one of four backends behind one interface. An admin picks the backend per workload, and transforms, model training, batch inference and live deployments read that choice.

## Providers

| id | how it runs a job | cost |
| --- | --- | --- |
| `local` | `remote/runner.py` in a temp dir, through the training queue in `training-runner.ts` | free |
| `modal` | the `fossantir-compute` Modal app in `remote/modal_app.py`, over its proxy-auth web api | estimated from a rate table |
| `beam` | the task queues in `remote/beam_app.py`, over Beam's task api | estimated from a rate table |

Every provider runs the same wrapper, `remote/runner.py`. It writes the job's inline files, downloads `inputs` from their urls, runs `command` with a timeout, then returns each `outputs` path inline as base64 or uploads it to the output's url. Jobs set `runtime` to `python` or `node`. The local provider maps `node` to the bun binary.

## Job io and staging

For a remote provider with `FOSSANTIR_PUBLIC_URL` set, `submitJob` moves every file bigger than `FOSSANTIR_COMPUTE_INLINE_BYTES` (8 MiB by default) into the staging directory and passes it as a signed GET url, and gives every output a signed PUT url. `runner.py` streams both directions in 1 MiB chunks. A file in a spec can be `{ path }` to stage a local file without reading it into memory. Staging lives on disk under `FOSSANTIR_COMPUTE_STAGING_DIR` (default `$TMPDIR/fossantir-compute-staging`), capped by `FOSSANTIR_COMPUTE_STAGING_GB` (default 50). Staged inputs are deleted when the job ends. Callers read outputs with `outputText` or `outputPath` and free them with `releaseOutputs`. The oldest jobs past the 300 job archive lose their outputs too.

Without a public url, everything travels inline in the job json.

## Python requirements

A spec can list `requirements`. `runner.py` hashes the sorted list with the python version, builds a venv with `--system-site-packages` under `FOSSANTIR_VENV_CACHE` using `uv` when it is on the path and pip otherwise, and reuses it for the next job with the same list. A python command runs inside that venv. The cache is `$TMPDIR/fossantir-venvs` locally and the `fossantir-venvs` volume on Modal and Beam. The log starts with `fossantir: built environment <hash>` or `fossantir: reused environment <hash>`.

Python transforms read requirements from `requirements.txt` or `transforms-python/requirements.txt` in the repo. A repo with requirements runs both the plan and run steps through compute, also on the local provider, so the imports resolve.

## Restarts

When the server starts, local jobs that were queued or running are marked failed, and remote jobs with a handle are polled again.

`hourlyUsd` prices cpu, memory and gpu per provider. Override the table with `FOSSANTIR_COMPUTE_RATES`, a JSON object such as `{"modal:H100": 3.95, "beam:cpu": 0.19}`. Each job records `estimatedCostUsd`.

## Api

All routes need an admin, except the signed io route.

- `GET /compute/api/settings` returns `{ workloads, providers }`. Each provider lists `configured`, `missing` env names and the `credentials` table of env names with a short description of each value.
- `PUT /compute/api/settings` with `{ "workloads": { "transforms": "modal" } }`. Workloads are `transforms`, `training`, `batch-inference` and `live-serving`. The training choice is stored by `training-runner.ts`, so `/fossantir/api/ai-models/training-runner` stays in sync.
- `GET /compute/api/providers`, `GET /compute/api/jobs`, `GET /compute/api/jobs/{id}`, `GET /compute/api/jobs/{id}/logs`, `POST /compute/api/jobs/{id}/cancel`.
- `GET|PUT /compute/api/io/{token}` is a signed url for job inputs and outputs. `signedUrl(key, method, ttl)` makes one under `FOSSANTIR_PUBLIC_URL`, signed with HMAC-SHA256 using `FOSSANTIR_COMPUTE_SIGNING_KEY`, or a random key per process. `server/index.ts` lets this path through without a session.

The admin page `web/ai-models.tsx` (`/workspace/fossantir-ai-models/`) shows one select per workload and a compute jobs table with state, cost, a logs dialog and a cancel button for running jobs. It refreshes every 4 seconds while a job runs.

## Where the workloads use it

- Transforms: `runCodeTransform` plans locally, then runs the `run` step on the transforms provider with the repo, the shim and the input CSVs. An input bigger than `FOSSANTIR_COMPUTE_INLINE_BYTES` (8 MiB by default) goes through a signed GET url when `FOSSANTIR_PUBLIC_URL` is set.
- Training: the grid search moved to `server/lib/model-search.ts`. When the training runner is not `local`, `model-studio-runner.ts` bundles `workers/train-worker.ts` for node with `Bun.build` and runs it as one remote job. The run records `computeJobId`.
- Batch inference: with a non-local provider, the job ships the trained model and all feature rows to `workers/predict-worker.ts` and records `computeJobId`.
- Live serving: `POST /foundry-ml-live/api/liveDeployments/{rid}/deployRemote` with `{ "provider": "modal" }` or `beam` registers the deployment's trained model on that provider's serving template and points the deployment at it. The template is `remote/serve.py`: Modal serves it from the `api` app as `PUT /models/{versionRid}` and `POST /predict`, with models on the `fossantir-models` volume. Beam serves it from the `fossantir-serve` endpoint in `beam_app.py`, where a body with `register` stores a model and any other body predicts. Both run the `workers/serve-worker.ts` bundle under node for each request, so predictions match the in-process model exactly.
- Live serving with your own endpoint: a deployment takes `backend: { provider, url }` with provider `modal` or `beam` and an https url. `transformJson` then posts `{ rows, modelVersionRid }` to that url with the provider's auth headers and expects `{ predictions }` back, one per row. `backend: null` goes back to in-process serving.

## Credentials

Set these in the server's environment. Keep them out of files in the repo.

| env | value |
| --- | --- |
| `FOSSANTIR_MODAL_URL` | the url `modal deploy` prints for `api` |
| `FOSSANTIR_MODAL_TOKEN_ID` | a modal proxy token id, from `modal workspace proxy-tokens create` |
| `FOSSANTIR_MODAL_TOKEN_SECRET` | the matching proxy token secret |
| `FOSSANTIR_BEAM_TOKEN` | a beam api token |
| `FOSSANTIR_BEAM_SERVE_URL` | the url `beam deploy` prints for `fossantir-serve`, optional |

Modal needs proxy tokens (`modal workspace proxy-tokens create`), not the cli tokens `modal token new` creates. Beam uses an API token sent as `Authorization: Bearer`.

## Tests

`server/test/compute.test.ts` covers local jobs, cancel, settings, signed urls, and modal and beam against a mocked fetch.

`server/test/compute-fake-modal.ts` is a fake Modal for tests. `fakeModal()` sets the three `FOSSANTIR_MODAL_*` variables to a fake url and credentials and installs a `setComputeFetch` hook that answers the `modal_app.py` api (`POST /jobs`, `GET /jobs/{id}`, `POST /jobs/{id}/cancel`) by running `remote/runner.py` on the host. Every other url goes to the real fetch, so signed io urls still reach the test server. `restore()` puts the env and fetch back. The end-to-end tests that use it are the remote transform in `code-transform-runner.test.ts`, big inputs and outputs over signed urls in `compute.test.ts`, remote training in `compute-training.test.ts` and `ml-toolkit.test.ts`, batch inference in `ml-batch-inference.test.ts`, and gpu predictions in `ml-toolkit.test.ts`.
